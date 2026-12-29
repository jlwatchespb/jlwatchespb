import assert from 'assert';
import { calculateLoanTerms, loanTermsFromInstallments, uniformInstallment } from '../../src/lib/finance/loans';
import { planLoan, todayISO } from '../../src/lib/domain/loan-plan';
import { buildLoanPayload } from '../../src/lib/domain/loans';
import { formatBRL, formatShortDate, matchesSearch, parseMoneyInput, parsePercentInput } from '../../src/lib/format';
import { checkInstallmentPlan, saleRemaining, suggestInstallmentValue, tradeDifference } from '../../src/lib/domain/manual-plan';
import { buildManualSaleCommand, buildManualTradeCommand } from '../../src/lib/domain/manual-deal-commands';
import { validateDealBalance } from '../../src/lib/finance/deal-balance';
import { buildCustomerTimeline, debtLabel, installmentState, itemStatusView, timelineDayLabel } from '../../src/lib/domain/views';
import { isBannedUserError, isInvalidSessionError } from '../../src/lib/auth/invalid-session';
import { guardRedirect, isPublicPath, safeNextPath } from '../../src/lib/auth/redirects';
import { validateCustomerInput } from '../../src/lib/domain/customers';
import { validateCost, saleMargin, validateItemInput, itemTotalCost } from '../../src/lib/domain/items';
import { applyPhotoChange, checkPhotos, photoColumns, photoPaths } from '../../src/lib/domain/item-photos';

const tests: Array<[string, () => void | Promise<void>]> = [];
const test = (name: string, fn: () => void | Promise<void>) => tests.push([name, fn]);

// ------------------------------------------------------------------ empréstimo

test('juros: % sobre o total, % ao mês (simples), valor fixo e sem juros', () => {
  const total = calculateLoanTerms({ principal: 2000, interestType: 'percent_total', interestRate: 25, installmentsCount: 5 });
  assert.ok(total.ok);
  if (total.ok) {
    assert.deepStrictEqual([total.terms.interestCents, total.terms.totalCents], [50000, 250000]);
    assert.deepStrictEqual(total.terms.installmentCents, [50000, 50000, 50000, 50000, 50000]);
  }
  const monthly = calculateLoanTerms({ principal: 2000, interestType: 'percent_monthly', interestRate: 10, installmentsCount: 4 });
  assert.ok(monthly.ok && monthly.terms.interestCents === 80000 && monthly.terms.totalCents === 280000);
  const fixed = calculateLoanTerms({ principal: 2000, interestType: 'fixed_amount', interestAmount: 500, installmentsCount: 5 });
  assert.ok(fixed.ok && fixed.terms.totalCents === 250000 && fixed.terms.interestRate === null);
  const zero = calculateLoanTerms({ principal: 900, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 3 });
  assert.ok(zero.ok && zero.terms.interestCents === 0 && uniformInstallment(zero.terms.installmentCents) === 30000);
  const fraction = calculateLoanTerms({ principal: 1000, interestType: 'percent_monthly', interestRate: 2.5, installmentsCount: 3 });
  assert.ok(fraction.ok && fraction.terms.interestCents === 7500 && fraction.terms.interestRate === 2.5);
});

test('grade: centavos que sobram vão para as primeiras parcelas e a soma fecha exatamente', () => {
  const res = calculateLoanTerms({ principal: 1000, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 3 });
  assert.ok(res.ok);
  if (!res.ok) return;
  assert.deepStrictEqual(res.terms.installmentCents, [33334, 33333, 33333]);
  assert.strictEqual(res.terms.installmentCents.reduce((a, b) => a + b, 0), res.terms.totalCents);
  assert.strictEqual(uniformInstallment(res.terms.installmentCents), null);
});

test('juros recusam entrada inválida (sem taxa, negativo, parcelas fora do limite)', () => {
  assert.strictEqual(calculateLoanTerms({ principal: 0, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 2 }).ok, false);
  assert.strictEqual(calculateLoanTerms({ principal: 100, interestType: 'percent_total', installmentsCount: 2 }).ok, false);
  assert.strictEqual(calculateLoanTerms({ principal: 100, interestType: 'fixed_amount', interestAmount: -1, installmentsCount: 2 }).ok, false);
  assert.strictEqual(calculateLoanTerms({ principal: 100, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 0 }).ok, false);
  assert.strictEqual(calculateLoanTerms({ principal: 100, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 121 }).ok, false);
});

test('"emprestei 2 mil em 5 de 500": juro fixo é a diferença; parcelas abaixo do emprestado são recusadas', () => {
  const ok = loanTermsFromInstallments(2000, 5, 500);
  assert.ok(ok.ok && ok.terms.interestType === 'fixed_amount' && ok.terms.interestCents === 50000);
  assert.strictEqual(loanTermsFromInstallments(2000, 5, 300).ok, false);
});

test('vencimentos: primeira data explícita segue no mesmo dia; fim de mês é limitado; antes da data do empréstimo é recusado', () => {
  const plan = planLoan({ principal: 2000, interestType: 'fixed_amount', interestAmount: 500, installmentsCount: 5, startDate: '2026-09-23', firstDueDate: '2026-10-10' });
  assert.ok(plan.ok);
  if (plan.ok) assert.deepStrictEqual(plan.schedule.map((s) => s.dueDate), ['2026-10-10', '2026-11-10', '2026-12-10', '2027-01-10', '2027-02-10']);
  const endOfMonth = planLoan({ principal: 300, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 3, startDate: '2026-12-01', firstDueDate: '2027-01-31' });
  assert.ok(endOfMonth.ok);
  if (endOfMonth.ok) assert.deepStrictEqual(endOfMonth.schedule.map((s) => s.dueDate), ['2027-01-31', '2027-02-28', '2027-03-31']);
  const before = planLoan({ principal: 300, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 3, startDate: '2026-09-23', firstDueDate: '2026-09-01' });
  assert.strictEqual(before.ok, false);
  const byDay = planLoan({ principal: 300, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 2, startDate: '2026-09-23', dueDay: 10 });
  assert.ok(byDay.ok && byDay.schedule[0].dueDate === '2026-10-10' && byDay.schedule[1].dueDate === '2026-11-10');
  // Sem data nem dia: mensal no mesmo dia do empréstimo, nunca "a cada 30 dias" (que escorrega)
  const monthly = planLoan({ principal: 2000, interestType: 'fixed_amount', interestAmount: 500, installmentsCount: 5, startDate: '2026-09-23' });
  assert.ok(monthly.ok);
  if (monthly.ok) assert.deepStrictEqual(monthly.schedule.map((s) => s.dueDate), ['2026-10-23', '2026-11-23', '2026-12-23', '2027-01-23', '2027-02-23']);
  const jan31 = planLoan({ principal: 200, interestType: 'fixed_amount', interestAmount: 0, installmentsCount: 2, startDate: '2027-01-31' });
  assert.ok(jan31.ok && jan31.schedule[0].dueDate === '2027-02-28');
});

test('payload da RPC: total = principal + juros e soma das parcelas = total', () => {
  const plan = planLoan({ principal: 2000, interestType: 'percent_total', interestRate: 25, installmentsCount: 5, startDate: '2026-09-23', firstDueDate: '2026-10-10' });
  assert.ok(plan.ok);
  if (!plan.ok) return;
  const payload = buildLoanPayload({ customerId: 'c1', principal: 2000, interestType: 'percent_total', interestRate: 25, installmentsCount: 5, source: 'manual', idempotencyKey: 'k1' }, plan);
  assert.strictEqual(payload.total_amount, payload.principal_amount + payload.interest_amount);
  assert.strictEqual(payload.installments.reduce((acc, i) => acc + i.original_value, 0), 2500);
  assert.strictEqual(payload.interest_rate, 25);
  assert.strictEqual(payload.idempotency_key, 'k1');
  assert.match(todayISO(new Date('2026-09-24T02:00:00Z')), /^2026-09-23$/, 'data de negócio no fuso do Brasil');
});

// ------------------------------------------------------------------ valores digitados

test('dinheiro digitado: milhar com ponto, decimal com vírgula, R$ e texto inválido', () => {
  assert.strictEqual(parseMoneyInput('3.200'), 3200);
  assert.strictEqual(parseMoneyInput('3200,50'), 3200.5);
  assert.strictEqual(parseMoneyInput('R$ 1.500,00'), 1500);
  assert.strictEqual(parseMoneyInput('1.000.000'), 1000000);
  assert.strictEqual(parseMoneyInput('2.5'), 2.5);
  assert.strictEqual(parseMoneyInput('abc'), null);
  assert.strictEqual(parseMoneyInput('1,234,5'), null);
  assert.strictEqual(parseMoneyInput(''), null);
  assert.strictEqual(parsePercentInput('2,5'), 2.5);
  assert.strictEqual(parsePercentInput('10%'), 10);
  assert.strictEqual(formatBRL(12450), 'R$ 12.450');
  assert.strictEqual(formatBRL(1500.5), 'R$ 1.500,50');
  assert.strictEqual(formatShortDate('2026-10-10', '2026-09-23'), '10/10');
  assert.strictEqual(formatShortDate('2027-01-10', '2026-09-23'), '10/01/2027');
  assert.ok(matchesSearch('joao', 'João Carlos') && !matchesSearch('maria', 'João'));
});

// ------------------------------------------------------------------ venda e troca manuais

test('parcelamento: 4 × 550 = 2200 fecha; 4 × 500 não fecha e não deixa salvar', () => {
  assert.strictEqual(saleRemaining(320000, 100000, 0), 220000);
  const ok = checkInstallmentPlan(220000, 4, 55000);
  assert.ok(ok.ok);
  assert.match(ok.message, /4 × R\$ 550 = R\$ 2\.200/);
  const bad = checkInstallmentPlan(220000, 4, 50000);
  assert.strictEqual(bad.ok, false);
  assert.match(bad.message, /Faltam R\$ 200/);
  assert.strictEqual(suggestInstallmentValue(220000, 4), 55000);
  assert.strictEqual(suggestInstallmentValue(100000, 3), null);
});

test('fluxo 3 (manual): 3200, 1000 no Pix e 4×550 vira o DealCommand balanceado', () => {
  const built = buildManualSaleCommand({
    customerId: 'c1', itemId: 'i1', totalValue: 3200, paymentMethod: 'pix', cashInflow: 1000,
    receivable: { totalAmount: 2200, installmentsCount: 4, installmentValue: 550, firstDueDate: '2026-10-10', intervalDays: 30 },
    idempotencyKey: 'venda-1',
  });
  assert.ok(built.ok);
  if (!built.ok) return;
  const c = built.command;
  assert.deepStrictEqual(c.itemsOut.map((i) => [i.itemId, i.negotiatedValue]), [['i1', 3200]]);
  assert.deepStrictEqual(c.cashIn.map((m) => [m.amount, m.method]), [[1000, 'pix']]);
  assert.deepStrictEqual(c.receivables.map((r) => [r.totalAmount, r.installments?.count, r.installments?.installmentAmount, r.installments?.firstDueDate]), [[2200, 4, 550, '2026-10-10']]);
  assert.ok(validateDealBalance(c).isBalanced);
  assert.strictEqual(c.idempotencyKey, 'venda-1');
});

test('venda com mercadoria recebida como parte do pagamento: entra em itemsIn e o balanço fecha', () => {
  const built = buildManualSaleCommand({ customerId: 'c', itemId: 'i', totalValue: 5000, cashInflow: 2000, itemIn: { name: 'Bros 2019', evaluatedValue: 3000 } });
  assert.ok(built.ok);
  if (!built.ok) return;
  assert.deepStrictEqual(built.command.itemsIn.map((i) => [i.description, i.negotiatedValue]), [['Bros 2019', 3000]]);
  assert.ok(validateDealBalance(built.command).isBalanced);
  assert.strictEqual(buildManualSaleCommand({ customerId: 'c', itemId: 'i', totalValue: 5000, itemIn: { name: '', evaluatedValue: 3000 } }).ok, false);
});

test('troca: entreguei Bros 17 mil, recebi XRE 22 mil → eu paguei 5 mil (itemOut, itemIn, cashOut, parcelas com 1º vencimento)', () => {
  const diff = tradeDifference(1700000, 2200000);
  assert.deepStrictEqual(diff, { direction: 'paid', balanceCents: 500000 });
  assert.deepStrictEqual(tradeDifference(100, 100), { direction: 'even', balanceCents: 0 });
  const built = buildManualTradeCommand({
    customerId: 'c', itemOutId: 'bros', itemIn: { name: 'XRE', evaluatedValue: 22000 }, tradeBalance: 5000, direction: 'paid',
    immediateCash: 2000, immediatePaymentMethod: 'pix', installments: { count: 3, value: 1000, firstDueDate: '2026-10-10' },
  });
  assert.ok(built.ok);
  if (!built.ok) return;
  const c = built.command;
  assert.deepStrictEqual(c.itemsOut.map((i) => i.negotiatedValue), [17000]);
  assert.deepStrictEqual(c.itemsIn.map((i) => [i.description, i.negotiatedValue]), [['XRE', 22000]]);
  assert.deepStrictEqual(c.cashOut.map((m) => m.amount), [2000]);
  assert.deepStrictEqual(c.payables.map((p) => [p.totalAmount, p.installments?.count, p.installments?.firstDueDate]), [[3000, 3, '2026-10-10']]);
  assert.ok(validateDealBalance(c).isBalanced);
});

// ------------------------------------------------------------------ telas

test('status em português: disponível, reservado, vendido e recebido em troca', () => {
  assert.deepStrictEqual(itemStatusView('disponivel'), { key: 'available', label: 'Disponível' });
  assert.deepStrictEqual(itemStatusView('reservado'), { key: 'reserved', label: 'Reservado' });
  assert.deepStrictEqual(itemStatusView('vendido', true), { key: 'sold', label: 'Vendido' });
  assert.deepStrictEqual(itemStatusView('disponivel', true), { key: 'trade_in', label: 'Recebido em troca' });
});

test('parcela: paga, parcial, atrasada, renegociada; dívida rotulada pela mercadoria ou "Empréstimo"', () => {
  const today = '2026-10-15';
  assert.strictEqual(installmentState({ status: 'paid', balance: 0, dueDate: '2026-10-10' }, today).key, 'paid');
  assert.strictEqual(installmentState({ status: 'partially_paid', balance: 300, dueDate: '2026-11-10', paidValue: 200 }, today).key, 'partial');
  assert.strictEqual(installmentState({ status: 'pending', balance: 500, dueDate: '2026-10-10' }, today).key, 'overdue');
  assert.strictEqual(installmentState({ status: 'renegotiated', balance: 0, dueDate: '2026-10-10' }, today).key, 'renegotiated');
  assert.strictEqual(debtLabel({ loanContractId: 'l', loanPrincipal: 2000 }, formatBRL), 'Empréstimo de R$ 2.000');
  assert.strictEqual(debtLabel({ dealId: 'd', itemsOut: ['iPhone 13'] }, formatBRL), 'iPhone 13');
});

test('histórico do cliente: vendas, trocas, empréstimos, pagamentos, abatimentos, renegociações e estornos em ordem', () => {
  const events = buildCustomerTimeline({
    deals: [
      { id: 'd1', deal_type: 'venda', created_at: '2026-09-10T12:00:00Z', total_value: 3200, deal_items: [{ direction: 'OUT', items: { name: 'iPhone 13' } }] },
      { id: 'd2', deal_type: 'troca', created_at: '2026-09-05T12:00:00Z', total_value: 17000, deal_items: [{ direction: 'OUT', items: { name: 'Bros' } }, { direction: 'IN', items: { name: 'XRE' } }] },
    ],
    loans: [{ id: 'l1', created_at: '2026-09-03T12:00:00Z', principal_amount: 2000, total_amount: 2500 }],
    settlements: [
      { id: 's1', kind: 'payment', amount: 500, created_at: '2026-09-23T15:00:00Z', reversal_of: null, receivable_id: 'r-loan' },
      { id: 's2', kind: 'adjustment', amount: 300, created_at: '2026-09-01T12:00:00Z', reversal_of: null, adjustment_type: 'discount', receivable_id: 'r-sale' },
      { id: 's3', kind: 'payment', amount: 500, created_at: '2026-09-23T16:00:00Z', reversal_of: 's1', receivable_id: 'r-loan' },
    ],
    renegotiations: [{ id: 'n1', created_at: '2026-09-20T12:00:00Z', renegotiated_amount: 1200, new_count: 4, receivable_id: 'r-sale' }],
    debtLabels: { 'r-loan': 'Empréstimo de R$ 2.000', 'r-sale': 'iPhone 13' },
  });
  assert.deepStrictEqual(events.map((e) => e.kind), ['reversal', 'payment', 'renegotiation', 'sale', 'trade', 'loan', 'adjustment']);
  const pay = events.find((e) => e.kind === 'payment')!;
  assert.deepStrictEqual([pay.direction, pay.amount, pay.detail], ['in', 500, 'Empréstimo de R$ 2.000']);
  assert.strictEqual(events.find((e) => e.kind === 'loan')!.direction, 'out');
  assert.strictEqual(events.find((e) => e.kind === 'trade')!.title, 'Troca — Bros por XRE');
  assert.strictEqual(timelineDayLabel('2026-09-23', '2026-09-23'), 'Hoje');
  assert.strictEqual(timelineDayLabel('2026-09-22', '2026-09-23'), 'Ontem');
  assert.strictEqual(timelineDayLabel('2026-09-10', '2026-09-23'), '10/09');
});

// ------------------------------------------------------------------ proteção de rotas

test('sessão: usuário desativado ou apagado perde os cookies; falha de rede não derruba ninguém', () => {
  assert.ok(isInvalidSessionError({ code: 'user_banned' }) && isBannedUserError({ code: 'user_banned' }));
  assert.ok(isInvalidSessionError({ code: 'user_not_found' }) && !isBannedUserError({ code: 'user_not_found' }));
  assert.ok(!isInvalidSessionError(new TypeError('fetch failed')) && !isBannedUserError(null));
});

test('rotas: /app/* sem sessão → /login?next; login com sessão → /app; recuperação de senha é pública', () => {
  assert.strictEqual(guardRedirect('/app/clientes', '?filtro=atrasados', false), '/login?next=%2Fapp%2Fclientes%3Ffiltro%3Datrasados');
  assert.strictEqual(guardRedirect('/app', '', false), '/login?next=%2Fapp');
  assert.strictEqual(guardRedirect('/login', '', true), '/app');
  assert.strictEqual(guardRedirect('/app/estoque', '', true), null);
  for (const p of ['/', '/login', '/acesso-desativado', '/esqueci-senha', '/redefinir-senha', '/auth/callback', '/api/operations/reverse']) assert.ok(isPublicPath(p), p);
  assert.strictEqual(isPublicPath('/app'), false);
  assert.strictEqual(isPublicPath('/loginx'), false);
  assert.strictEqual(isPublicPath('/cadastro'), false, 'não existe cadastro público');
});

test('next só aceita rotas internas do app (sem open redirect)', () => {
  assert.strictEqual(safeNextPath('/app/clientes/1'), '/app/clientes/1');
  assert.strictEqual(safeNextPath('/redefinir-senha'), '/redefinir-senha');
  for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', '/login', '/appx', '/app\r\nx', '']) assert.strictEqual(safeNextPath(bad), '/app', bad);
});

// ------------------------------------------------------------------ validações de cadastro

test('cliente: só nome obrigatório; CPF/CNPJ e telefone conferidos', () => {
  assert.ok(validateCustomerInput({ name: 'Carlos' }).ok);
  assert.strictEqual(validateCustomerInput({ name: '  ' }).ok, false);
  assert.strictEqual(validateCustomerInput({ name: 'Carlos', document: '123' }).ok, false);
  assert.ok(validateCustomerInput({ name: 'Carlos', document: '123.456.789-09', phone: '(83) 99999-9999' }).ok);
  assert.strictEqual(validateCustomerInput({ name: 'Carlos', phone: '123' }).ok, false);
});

test('imagens da mercadoria: a primeira é a principal, ordem mantida, caminho e quantidade conferidos', () => {
  assert.deepStrictEqual(photoPaths({ photo_url: null }), []);
  assert.deepStrictEqual(photoPaths({ photo_url: 'a', extra_photos: ['b'] }), ['a', 'b']);
  assert.deepStrictEqual(photoColumns([]), { photo_url: null, extra_photos: [] });
  assert.deepStrictEqual(applyPhotoChange(['a', 'b'], { add: ['c', 'a'] }), ['a', 'b', 'c']);
  assert.deepStrictEqual(applyPhotoChange(['a', 'b', 'c'], { cover: 'c' }), ['c', 'a', 'b']);
  assert.deepStrictEqual(photoColumns(applyPhotoChange(['a', 'b'], { remove: 'a' })), { photo_url: 'b', extra_photos: [] }, 'removida a principal, a próxima assume');
  assert.deepStrictEqual(applyPhotoChange(['a'], { cover: 'x' }), ['a']);
  const path = (i: number) => `loja/00000000-0000-0000-0000-0000000000${10 + i}.jpg`;
  assert.strictEqual(checkPhotos([path(1)]), null);
  for (const bad of ['x', [''], ['clientes/00000000.jpg'], ['loja/../segredo.jpg'], Array.from({ length: 13 }, (_, i) => path(i))]) assert.ok(checkPhotos(bad), String(bad).slice(0, 40));
});

test('mercadoria: nome e valor de compra obrigatórios; campos do tipo validados; custo total = compra + custos', () => {
  assert.ok(validateItemInput({ name: 'iPhone 13', acquisitionCost: 2000 }).ok);
  assert.strictEqual(validateItemInput({ name: '', acquisitionCost: 2000 }).ok, false);
  assert.strictEqual(validateItemInput({ name: 'X', acquisitionCost: NaN }).ok, false);
  const year = [{ key: 'ano', label: 'Ano', kind: 'numero' as const, decimals: 0, digits: 4 }];
  assert.strictEqual(validateItemInput({ name: 'X', acquisitionCost: 1, values: { ano: '20190' } }, year).ok, false);
  const typed = validateItemInput({ name: 'X', acquisitionCost: 1, values: { ano: '2019' } }, year);
  assert.ok(typed.ok && typed.data.attributes?.ano === 2019);
  const untyped = validateItemInput({ name: 'X', acquisitionCost: 1, values: { marca: ' Seiko ' } });
  assert.ok(untyped.ok && untyped.data.brand === 'Seiko');
  const costTypes = ['Conserto', 'Troca de bateria'];
  assert.deepStrictEqual(validateCost({ category: 'Troca de bateria', amount: 200 }, costTypes), { ok: true, data: { category: 'Troca de bateria', description: 'Troca de bateria', amount: 200 } });
  for (const bad of [{ category: 'Frete', amount: 200 }, { category: '', amount: 200 }, { category: 'Conserto', amount: 0 }]) assert.strictEqual(validateCost(bad, costTypes).ok, false);
  assert.strictEqual(validateCost({ category: 'Conserto', amount: 200 }, []).ok, false);
  assert.deepStrictEqual(saleMargin(2300, 1100), { value: 1200, percent: 52.2 });
  assert.deepStrictEqual(saleMargin(900, 1000.5), { value: -100.5, percent: -11.2 });
  assert.deepStrictEqual(saleMargin(0, 10), { value: -10, percent: null });
  assert.strictEqual(itemTotalCost(2000, [{ amount: 200 }, { amount: 50 }]), 2250);
});

test('formulário: venda e troca de mercadoria fora do estoque (custo opcional) geram o mesmo DealCommand', () => {
  const sale = buildManualSaleCommand({ customerId: 'c', newItem: { name: 'iPhone 15' }, totalValue: 3000, cashInflow: 3000, paymentMethod: 'pix' });
  assert.ok(sale.ok);
  if (sale.ok) assert.deepStrictEqual(sale.command.itemsOut.map((i) => [i.description, i.newItem, i.acquisitionValue, i.itemId]), [['iPhone 15', true, undefined, undefined]]);
  const known = buildManualSaleCommand({ customerId: 'c', newItem: { name: 'Fone', acquisitionCost: 80 }, totalValue: 150, cashInflow: 150 });
  assert.ok(known.ok && known.command.itemsOut[0].acquisitionValue === 80);
  assert.strictEqual(buildManualSaleCommand({ customerId: 'c', totalValue: 150, cashInflow: 150 }).ok, false, 'precisa de item do estoque ou descrito');
  const trade = buildManualTradeCommand({ customerId: 'c', itemOutNew: { name: 'Bros' }, itemIn: { name: 'XRE', evaluatedValue: 22000 }, tradeBalance: 5000, direction: 'paid', immediateCash: 5000 });
  assert.ok(trade.ok && trade.command.itemsOut[0].newItem === true && validateDealBalance(trade.command).isBalanced);
});

(async () => {
  let failed = 0;
  console.log('\nTESTES UNITÁRIOS DOS MÓDULOS DO APP\n───────────────────────────────────');
  for (const [name, fn] of tests) {
    try {
      await fn();
      console.log(`  \x1b[32m✓\x1b[0m ${name}`);
    } catch (err) {
      failed++;
      console.error(`  \x1b[31m✗\x1b[0m ${name}\n    ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`\n${tests.length - failed}/${tests.length} testes passaram.`);
  if (failed > 0) process.exit(1);
})();
