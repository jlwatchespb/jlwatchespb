// tests/e2e/rpc-security.e2e.ts
// Fase M — testes de segurança das RPCs contra o Supabase real.
// Loja única: usuário ATIVO movimenta os registros de qualquer colega e assina como autor;
// visitante (anon) e usuário INATIVO não leem nem gravam nada; erro desfaz a operação inteira.

import assert from 'assert';
import { PDFDocument } from 'pdf-lib';
import { renderLoanDocumentPdf, type LoanDocument } from '../../src/lib/loan-document';
import { anonClient, createTestUser, run, seedCustomer, seedItem, test, TestUser } from './helpers';

function dealPayload(customerId: string, itemIds: string[], total: number) {
  return {
    customer_id: customerId,
    deal_type: 'venda',
    total_value: total,
    recognized_profit: 0,
    source: 'manual',
    items_out: itemIds.map((id) => ({ item_id: id, evaluated_value: total / itemIds.length })),
    items_in: [],
    cash_movements: [{ direction: 'IN', amount: total, payment_method: 'pix' }],
    receivables: [],
    payables: [],
    adjustments: [],
  };
}

async function countDeals(user: TestUser): Promise<number> {
  const { count, error } = await user.client.from('deals').select('id', { count: 'exact', head: true }).eq('user_id', user.id);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

async function itemStatus(user: TestUser, itemId: string): Promise<string | undefined> {
  const { data } = await user.client.from('items').select('status').eq('id', itemId).maybeSingle();
  return data?.status;
}

let userA: TestUser;
let userB: TestUser;
let inactive: TestUser;
let storeBefore: { document: string | null; address: string | null } | undefined;
let customerA: string;
let customerB: string;
let itemA: string;
let itemB: string;

test('setup: dois usuários ativos da mesma loja e um inativo', async () => {
  userA = await createTestUser('sec-a');
  userB = await createTestUser('sec-b');
  inactive = await createTestUser('sec-inativo', {}, { active: false });
  customerA = await seedCustomer(userA, 'Cliente do A');
  customerB = await seedCustomer(userB, 'Cliente do B');
  itemA = await seedItem(userA, 'Moto do A', 5000);
  itemB = await seedItem(userB, 'Moto do B', 5000);
});

test('lucro adulterado e custo adulterado no payload são ignorados pelo banco', async () => {
  const item = await seedItem(userA, 'Item com custo real', 2000);
  const { data, error } = await userA.client.rpc('execute_deal_transaction', {
    p_payload: {
      ...dealPayload(customerA, [item], 3000),
      recognized_profit: 50000,
      items_out: [{ item_id: item, evaluated_value: 3000, acquisition_cost: 1 }],
    },
  });
  assert.ifError(error);
  const dealId = (data as { deal_id: string }).deal_id;
  const { data: deal } = await userA.client.from('deals').select('recognized_profit, profit_pending').eq('id', dealId).single();
  assert.deepStrictEqual([Number(deal!.recognized_profit), deal!.profit_pending], [1000, false]);

  const tamper = await userA.client.from('deals').update({ recognized_profit: 50000 }).eq('id', dealId).select('recognized_profit').single();
  assert.ifError(tamper.error);
  assert.strictEqual(Number(tamper.data!.recognized_profit), 1000, 'nem UPDATE direto pode adulterar lucro');

  const changedPrice = await userA.client.from('deals').update({ total_value: 90000 }).eq('id', dealId);
  assert.strictEqual(changedPrice.error?.code, '42501', 'o preço do negócio é imutável por UPDATE direto');
  const changedItem = await userA.client.from('deal_items').update({ direction: 'IN' }).eq('deal_id', dealId);
  assert.strictEqual(changedItem.error?.code, '42501', 'o vínculo de saída não pode ser alterado diretamente');
});

test('CMV soma custos adicionais e múltiplos itens reais', async () => {
  const first = await seedItem(userA, 'Primeiro item do lote', 1200);
  const second = await seedItem(userA, 'Segundo item do lote', 700);
  const cost = await userA.client.from('item_costs').insert({ user_id: userA.id, item_id: first, category: 'Conserto', description: 'Conserto', amount: 150 });
  assert.ifError(cost.error);
  const { data, error } = await userA.client.rpc('execute_deal_transaction', {
    p_payload: { ...dealPayload(customerA, [first, second], 3000), recognized_profit: 99999 },
  });
  assert.ifError(error);
  const dealId = (data as { deal_id: string }).deal_id;
  const { data: deal } = await userA.client.from('deals').select('recognized_profit').eq('id', dealId).single();
  assert.strictEqual(Number(deal!.recognized_profit), 950); // 3000 - (1200 + 150 + 700)
});

test('custo pendente zera o lucro até resolver exatamente o item vendido', async () => {
  const { data, error } = await userA.client.rpc('execute_deal_transaction', {
    p_payload: {
      ...dealPayload(customerA, [], 3000),
      recognized_profit: 50000,
      items_out: [{ name: 'iPhone avulso', evaluated_value: 3000 }],
    },
  });
  assert.ifError(error);
  const dealId = (data as { deal_id: string; items_out_ids: string[] }).deal_id;
  const itemId = (data as { items_out_ids: string[] }).items_out_ids[0];
  const before = await userA.client.from('deals').select('recognized_profit, profit_pending').eq('id', dealId).single();
  assert.deepStrictEqual([Number(before.data!.recognized_profit), before.data!.profit_pending], [0, true]);
  const resolved = await userA.client.rpc('resolve_item_cost', { p_payload: { item_id: itemId, acquisition_cost: 2000 } });
  assert.ifError(resolved.error);
  const after = await userA.client.from('deals').select('recognized_profit, profit_pending').eq('id', dealId).single();
  assert.deepStrictEqual([Number(after.data!.recognized_profit), after.data!.profit_pending], [1000, false]);
});

test('anon não executa execute_deal_transaction (permission denied)', async () => {
  const { error } = await anonClient().rpc('execute_deal_transaction', { p_payload: dealPayload(customerA, [itemA], 6000) });
  assert.ok(error, 'anon deveria receber erro');
  assert.strictEqual(error.code, '42501', `esperado 42501, recebido ${error.code}: ${error.message}`);
});

test('anon não executa apply_obligation_settlement, reschedule_installment nem get_dashboard_indicators', async () => {
  const anon = anonClient();
  for (const [fn, args] of [
    ['apply_obligation_settlement', { p_payload: {} }],
    ['reschedule_installment', { p_payload: {} }],
    ['get_dashboard_indicators', {}],
  ] as const) {
    const { error } = await anon.rpc(fn, args);
    assert.ok(error, `${fn}: anon deveria receber erro`);
    assert.strictEqual(error.code, '42501', `${fn}: esperado 42501, recebido ${error.code}`);
  }
});

test('usuário A vende item cadastrado pelo B: o negócio fica com A como autor e o cadastro continua de B', async () => {
  const itemB1 = await seedItem(userB, 'Relógio do B', 5000);
  const { data, error } = await userA.client.rpc('execute_deal_transaction', { p_payload: dealPayload(customerB, [itemB1], 6000) });
  assert.ifError(error);
  const { data: deal } = await userB.client.from('deals').select('user_id, recognized_profit').eq('id', (data as { deal_id: string }).deal_id).single();
  assert.deepStrictEqual([deal!.user_id, Number(deal!.recognized_profit)], [userA.id, 1000]);
  const { data: item } = await userB.client.from('items').select('user_id, status').eq('id', itemB1).single();
  assert.deepStrictEqual([item!.user_id, item!.status], [userB.id, 'vendido']);
});

test('item válido + item já vendido no mesmo payload: rollback total, o válido não é baixado', async () => {
  const sold = await seedItem(userB, 'Item já vendido', 100);
  assert.ifError((await userB.client.rpc('execute_deal_transaction', { p_payload: dealPayload(customerB, [sold], 200) })).error);
  const before = await countDeals(userA);
  const { error } = await userA.client.rpc('execute_deal_transaction', { p_payload: dealPayload(customerA, [itemA, sold], 6000) });
  assert.ok(error, 'deveria falhar');
  assert.strictEqual(await itemStatus(userA, itemA), 'disponivel', 'o item válido não pode ficar vendido após rollback');
  assert.strictEqual(await countDeals(userA), before);
});

test('cliente inexistente é recusado sem efeito colateral', async () => {
  const before = await countDeals(userA);
  const { error } = await userA.client.rpc('execute_deal_transaction', { p_payload: dealPayload('00000000-0000-4000-8000-000000000000', [itemA], 6000) });
  assert.ok(error, 'deveria falhar');
  assert.match(error.message, /Cliente .* não encontrado/);
  assert.strictEqual(await countDeals(userA), before);
  assert.strictEqual(await itemStatus(userA, itemA), 'disponivel');
});

test('nenhum usuário grava registro em nome de outro nem troca o autor', async () => {
  const forged = await userA.client.from('customers').insert({ user_id: userB.id, name: 'Falso' });
  assert.strictEqual(forged.error?.code, '42501');
  const edit = await userA.client.from('customers').update({ name: 'Cliente do B (editado por A)', user_id: userA.id }).eq('id', customerB).select('name, user_id').single();
  assert.ifError(edit.error);
  assert.deepStrictEqual(edit.data, { name: 'Cliente do B (editado por A)', user_id: userB.id }, 'edita, mas o autor não muda');
});

test('indicadores são os da loja: iguais para todos os usuários ativos', async () => {
  const [a, b] = await Promise.all([userA.client.rpc('get_dashboard_indicators'), userB.client.rpc('get_dashboard_indicators')]);
  assert.ifError(a.error);
  assert.ifError(b.error);
  assert.deepStrictEqual(a.data, b.data);
});

test('usuário A recebe e reagenda dívida registrada pelo B; o pagamento é assinado por A', async () => {
  const itemB2 = await seedItem(userB, 'Celular do B', 500);
  const { data, error } = await userB.client.rpc('execute_deal_transaction', {
    p_payload: {
      ...dealPayload(customerB, [itemB2], 1000),
      cash_movements: [],
      receivables: [{
        total_amount: 1000,
        installments: [{ installment_number: 1, total_installments: 1, original_value: 1000, due_date: '2026-12-15' }],
      }],
    },
  });
  assert.ifError(error);
  const receivableId = (data as { receivable_ids: string[] }).receivable_ids[0];
  const { data: inst } = await userB.client.from('installments').select('id').eq('receivable_id', receivableId).single();

  const pay = await userA.client.rpc('apply_obligation_settlement', {
    p_payload: { receivable_id: receivableId, kind: 'payment', amount: 100, payment_method: 'pix' },
  });
  assert.ifError(pay.error);

  const resched = await userA.client.rpc('reschedule_installment', {
    p_payload: { installment_id: inst!.id, new_due_date: '2027-01-10' },
  });
  assert.ifError(resched.error);

  const { data: rec } = await userB.client.from('receivables').select('balance').eq('id', receivableId).single();
  assert.strictEqual(Number(rec!.balance), 900, 'B vê o recebimento feito por A');
  const { data: payments } = await userB.client.from('payments').select('user_id, amount').eq('installment_id', inst!.id);
  assert.deepStrictEqual(payments!.map((p) => [p.user_id, Number(p.amount)]), [[userA.id, 100]]);
});

test('pagamento acima do saldo é rejeitado sem efeito colateral', async () => {
  const item = await seedItem(userA, 'Notebook do A', 800);
  const { data, error } = await userA.client.rpc('execute_deal_transaction', {
    p_payload: {
      ...dealPayload(customerA, [item], 1200),
      cash_movements: [],
      receivables: [{
        total_amount: 1200,
        installments: [
          { installment_number: 1, total_installments: 2, original_value: 600, due_date: '2026-11-10' },
          { installment_number: 2, total_installments: 2, original_value: 600, due_date: '2026-12-10' },
        ],
      }],
    },
  });
  assert.ifError(error);
  const receivableId = (data as { receivable_ids: string[] }).receivable_ids[0];

  const over = await userA.client.rpc('apply_obligation_settlement', {
    p_payload: { receivable_id: receivableId, kind: 'payment', amount: 1500, payment_method: 'pix' },
  });
  assert.ok(over.error, 'excesso deveria falhar');

  const { data: insts } = await userA.client.from('installments').select('id').eq('receivable_id', receivableId);
  const { count } = await userA.client.from('payments').select('id', { count: 'exact', head: true }).in('installment_id', insts!.map((i) => i.id));
  assert.strictEqual(count, 0, 'nenhum pagamento parcial pode ficar gravado');
});

test('A estorna e renegocia o que B registrou; ninguém apaga pagamento nem altera caixa (histórico só-inclusão)', async () => {
  const itemB3 = await seedItem(userB, 'Som do B', 300);
  const { data } = await userB.client.rpc('execute_deal_transaction', {
    p_payload: {
      ...dealPayload(customerB, [itemB3], 2000),
      cash_movements: [],
      receivables: [{
        total_amount: 2000,
        installments: [
          { installment_number: 1, total_installments: 2, original_value: 1000, due_date: '2026-11-15' },
          { installment_number: 2, total_installments: 2, original_value: 1000, due_date: '2026-12-15' },
        ],
      }],
    },
  });
  const receivableId = (data as { receivable_ids: string[] }).receivable_ids[0];
  const pay = await userB.client.rpc('apply_obligation_settlement', {
    p_payload: { receivable_id: receivableId, kind: 'payment', amount: 300, payment_method: 'pix' },
  });
  assert.ifError(pay.error);
  const settlementId = (pay.data as { settlement_id: string }).settlement_id;

  const reverse = await userA.client.rpc('reverse_settlement', { p_payload: { settlement_id: settlementId } });
  assert.ifError(reverse.error);

  const reneg = await userA.client.rpc('renegotiate_installments', { p_payload: { receivable_id: receivableId, new_count: 4 } });
  assert.ifError(reneg.error);

  const del = await userB.client.from('payments').delete().eq('user_id', userB.id).select();
  assert.ok(del.error || (del.data ?? []).length === 0, 'nem o dono apaga pagamento');
  const upd = await userB.client.from('cash_movements').update({ amount: 1 }).eq('user_id', userB.id).select();
  assert.ok(upd.error || (upd.data ?? []).length === 0, 'nem o dono altera movimento de caixa');

  const { data: rec } = await userB.client.from('receivables').select('balance').eq('id', receivableId).single();
  assert.strictEqual(Number(rec!.balance), 2000, 'estorno devolveu os 300 e a renegociação manteve o total');
});

test('anon não executa as RPCs de estorno, renegociação, documento e acesso', async () => {
  const anon = anonClient();
  for (const [fn, args] of [
    ['reverse_settlement', { p_payload: {} }],
    ['renegotiate_installments', { p_payload: {} }],
    ['is_active_member', {}],
    ['issue_loan_document', { p_loan_id: customerA }],
  ] as const) {
    const { error } = await anon.rpc(fn, args);
    assert.ok(error, `${fn}: anon deveria receber erro`);
    assert.strictEqual(error.code, '42501', `${fn}: esperado 42501, recebido ${error.code}`);
  }
});

test('usuário inativo não lê, não grava e não executa nenhuma operação', async () => {
  for (const table of ['customers', 'items', 'item_costs', 'deals', 'deal_items', 'cash_movements', 'receivables', 'payables', 'payments', 'installments',
    'adjustments', 'audit_log', 'renegotiations', 'settlements', 'loan_contracts', 'loan_contract_documents', 'store_settings']) {
    const { data } = await inactive.client.from(table).select('*').limit(5);
    assert.deepStrictEqual(data ?? [], [], `${table}: inativo leu dados`);
  }
  assert.ok((await inactive.client.from('customers').insert({ user_id: inactive.id, name: 'Intruso' })).error);
  assert.deepStrictEqual((await inactive.client.from('customers').update({ name: 'x' }).eq('id', customerA).select('id')).data ?? [], []);
  assert.deepStrictEqual((await inactive.client.from('customers').delete().eq('id', customerA).select('id')).data ?? [], []);
  for (const [fn, args] of [
    ['get_dashboard_indicators', {}],
    ['execute_deal_transaction', { p_payload: dealPayload(customerA, [itemA], 6000) }],
    ['create_loan_contract', { p_payload: loanPayload(customerA) }],
    ['resolve_item_cost', { p_payload: { item_id: itemA, acquisition_cost: 1 } }],
    ['merge_provisional_customer', { p_payload: { source_id: customerA, target_id: customerB } }],
    ['merge_provisional_item', { p_payload: { source_id: itemA, target_id: itemB } }],
  ] as const) {
    const { error } = await inactive.client.rpc(fn, args);
    assert.strictEqual(error?.code, '42501', `${fn}: ${error?.code} ${error?.message}`);
  }
  assert.strictEqual(await itemStatus(userA, itemA), 'disponivel');
});

// ------------------------------------------------------------------ empréstimos (loan_contracts)

function loanPayload(customerId: string) {
  const due = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  return {
    customer_id: customerId, principal_amount: 1000, interest_type: 'fixed_amount', interest_rate: null, interest_amount: 200, total_amount: 1200,
    installments_count: 2,
    installments: [{ installment_number: 1, original_value: 600, due_date: due }, { installment_number: 2, original_value: 600, due_date: due }],
  };
}

test('empréstimo: anon não executa create_loan_contract', async () => {
  const { error } = await anonClient().rpc('create_loan_contract', { p_payload: loanPayload(customerA) });
  assert.ok(error);
  assert.strictEqual(error.code, '42501', `esperado 42501, recebido ${error.code}`);
});

test('empréstimo: A cria para cliente do B e B recebe; inativo não liquida, estorna nem emite documento', async () => {
  const own = await userA.client.rpc('create_loan_contract', { p_payload: loanPayload(customerB) });
  assert.ifError(own.error);
  const { loan_contract_id: loanId, receivable_id: receivableId } = own.data as { loan_contract_id: string; receivable_id: string };
  const payment = { p_payload: { kind: 'payment', receivable_id: receivableId, amount: 100, payment_method: 'pix', source: 'manual' } };
  const denied = await inactive.client.rpc('apply_obligation_settlement', payment);
  assert.strictEqual(denied.error?.code, '42501', denied.error?.message);
  const pay = await userB.client.rpc('apply_obligation_settlement', payment);
  assert.ifError(pay.error);
  for (const [fn, args] of [
    ['reverse_settlement', { p_payload: { settlement_id: (pay.data as { settlement_id: string }).settlement_id } }],
    ['renegotiate_installments', { p_payload: { receivable_id: receivableId, new_count: 4 } }],
    ['reschedule_installment', { p_payload: { installment_id: loanId, new_due_date: '2030-01-10' } }],
    ['issue_loan_document', { p_loan_id: loanId }],
  ] as const) {
    const { error } = await inactive.client.rpc(fn, args);
    assert.strictEqual(error?.code, '42501', `${fn}: ${error?.code} ${error?.message}`);
  }
  const { data: rec } = await userA.client.from('receivables').select('balance').eq('id', receivableId).single();
  assert.strictEqual(Number(rec!.balance), 1100);
});

test('empréstimo: ninguém altera ou apaga o contrato direto pela API (status só muda pela dívida)', async () => {
  const { data } = await userA.client.from('loan_contracts').select('id').eq('status', 'active').limit(1).single();
  const upd = await userA.client.from('loan_contracts').update({ status: 'paid', total_amount: 1 }).eq('id', data!.id).select('id');
  assert.ok(upd.error || (upd.data ?? []).length === 0, 'UPDATE direto bloqueado');
  const del = await userA.client.from('loan_contracts').delete().eq('id', data!.id).select('id');
  assert.ok(del.error || (del.data ?? []).length === 0, 'DELETE direto bloqueado');
  const { data: after } = await userA.client.from('loan_contracts').select('status, total_amount').eq('id', data!.id).single();
  assert.deepStrictEqual([after!.status, Number(after!.total_amount)], ['active', 1200]);
});

test('documento do empréstimo preserva snapshot, versiona alterações e gera PDF A4', async () => {
  const own = await userA.client.rpc('create_loan_contract', { p_payload: loanPayload(customerA) });
  assert.ifError(own.error);
  const loanId = (own.data as { loan_contract_id: string }).loan_contract_id;
  // Dados da loja são uma linha só: guarda o que havia e devolve no fim do arquivo
  const original = await userA.client.from('store_settings').select('document, address').single();
  assert.ifError(original.error);
  storeBefore = original.data;
  assert.ifError((await userB.client.from('store_settings').update({ document: '123.456.789-01', address: 'Rua do Credor, 10' }).eq('id', true)).error);
  assert.ifError((await userA.client.from('customers').update({ document: '987.654.321-00', address: 'Rua do Devedor, 20' }).eq('id', customerA)).error);
  const first = await userA.client.rpc('issue_loan_document', { p_loan_id: loanId });
  assert.ifError(first.error);
  assert.strictEqual(first.data.version, 1);
  const repeat = await userA.client.rpc('issue_loan_document', { p_loan_id: loanId });
  assert.ifError(repeat.error);
  assert.strictEqual(repeat.data.version, 1);
  assert.strictEqual(repeat.data.already_issued, true);

  assert.ifError((await userA.client.from('customers').update({ address: 'Rua Nova, 30' }).eq('id', customerA)).error);
  const second = await userA.client.rpc('issue_loan_document', { p_loan_id: loanId });
  assert.ifError(second.error);
  assert.strictEqual(second.data.version, 2);
  const { data: docs, error } = await userA.client.from('loan_contract_documents').select('*').eq('loan_contract_id', loanId).order('version');
  assert.ifError(error);
  assert.strictEqual(docs!.length, 2);
  assert.strictEqual(docs![0].debtor_snapshot.address, 'Rua do Devedor, 20');
  assert.strictEqual(docs![1].debtor_snapshot.address, 'Rua Nova, 30');
  const pdf = await renderLoanDocumentPdf(docs![0] as LoanDocument);
  assert.ok(Buffer.from(pdf).subarray(0, 5).toString() === '%PDF-');
  const loaded = await PDFDocument.load(pdf);
  assert.deepStrictEqual(loaded.getPage(0).getSize(), { width: 595.28, height: 841.89 });
});

test('devolve os dados da loja alterados pelo teste', async () => {
  assert.ok(storeBefore);
  assert.ifError((await userA.client.from('store_settings').update(storeBefore).eq('id', true)).error);
});

// ------------------------------------------------------------------ avulsos (vincular)

test('avulsos: anon não vincula; B vincula avulso do A ao próprio cliente', async () => {
  for (const fn of ['merge_provisional_customer', 'merge_provisional_item', 'resolve_item_cost']) {
    const { error } = await anonClient().rpc(fn, { p_payload: {} });
    assert.ok(error, `${fn}: anon deveria receber erro`);
    assert.strictEqual(error.code, '42501', `${fn}: esperado 42501, recebido ${error.code}`);
  }

  const { data: avulso } = await userA.client.from('customers').insert({ user_id: userA.id, name: 'Avulso do A', is_provisional: true }).select('id').single();
  const merged = await userB.client.rpc('merge_provisional_customer', { p_payload: { source_id: avulso!.id, target_id: customerB } });
  assert.ifError(merged.error);
  const { data: gone } = await userA.client.from('customers').select('id').eq('id', avulso!.id);
  assert.deepStrictEqual(gone, [], 'avulso some depois de vinculado');
});

run('SEGURANÇA DAS RPCs (Supabase real)');
