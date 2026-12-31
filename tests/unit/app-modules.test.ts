import assert from 'assert';
import { summarizeActivity } from '../../src/lib/domain/transaction-activity';
import { brandsFor, composition, emptyFee, feeOf, lineAmount } from '../../src/lib/domain/finance-adjustments';
import { documentDraft, documentPayload, sameDocument } from '../../src/lib/domain/finance-document';
import { addPart, checkPlan, monthlyFrom, planPayload, planTotal, scaleTo, splitEvenly } from '../../src/lib/finance/installment-plan';
import { partyColumns, partyOf, partyProblem, sameParty, unlinked } from '../../src/lib/domain/finance-party';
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

test('financeiro: baixas parciais e estornos mantêm a parcela única e o saldo do pedido', () => {
  const row = { id: 'caixa', entry_id: 'atual', settlement_id: 'baixa', realized: true, origin: 'Compra' };
  const event = { user_id: 'ana', created_at: '2026-12-01T12:00:00Z' };
  const installment = {
    id: 'parcela', installment_number: 1, total_installments: 1, original_value: 120,
    paid_value: 20, adjusted_value: 0, added_value: 0, balance: 100, due_date: '2027-01-10', status: 'partially_paid',
    payments: [
      { id: 'um', settlement_id: 'baixa', payment_date: '2026-12-03', reversal_of: null },
      { id: 'dois', settlement_id: 'outra', payment_date: '2026-12-05', reversal_of: null },
      { id: 'tres', settlement_id: 'estorno', payment_date: '2026-12-06', reversal_of: 'dois' },
    ],
    adjustments: [], finance_adjustments: [], finance_row_details: [{ description: 'Sinal corrigido' }],
  };
  const open = { ...installment, id: 'aberta', paid_value: 0, balance: 120, status: 'pending', due_date: '2027-02-10', payments: [], finance_row_details: [] };
  const title = {
    ...event, id: 'titulo', deal_id: null, finance_entry_id: 'atual', total_amount: 120, paid_amount: 20, balance: 100,
    finance_entries: { description: 'Pagamento', canceled_at: null }, installments: [installment],
    settlements: [
      { ...event, id: 'baixa', created_at: '2026-12-03T12:00:00Z', kind: 'payment', amount: 20, replaced: false, reversal_of: null },
      { ...event, id: 'outra', created_at: '2026-12-05T12:00:00Z', kind: 'payment', amount: 10, replaced: false, reversal_of: null },
      { ...event, id: 'estorno', created_at: '2026-12-06T12:00:00Z', kind: 'payment', amount: 10, replaced: false, reversal_of: 'outra' },
    ],
  };
  const order = { cost: 400, paid: 20, pending: 100, remaining: 380 };
  const canceled = { ...title, id: 'cancelado', finance_entry_id: 'anterior', finance_entries: { description: 'Cancelado', canceled_at: '2026-12-02' } };
  const change = { ...event, created_at: '2026-12-02T12:00:00Z', action_type: 'FINANCE_REPLACE', fields: ['Contraparte', 'Valor'], before_amount: '100.00', after_amount: '120', reason: null };
  const { schedule, history, settlement, title: own } = summarizeActivity(row, [canceled, title], [change], order);
  assert.equal(schedule?.installments.length, 1);
  assert.equal(schedule?.installments[0].current, true);
  assert.equal(schedule?.installments[0].description, 'Sinal corrigido');
  assert.equal(schedule?.installments[0].adjustable, false);
  assert.equal(schedule?.installments[0].lastPayment, '2026-12-03');
  assert.equal(schedule?.installments[0].balance, 100);
  assert.equal(schedule?.remaining, 380);
  assert.equal(schedule?.pending, 100);
  assert.deepEqual(history.map(e => e.label), ['Estorno de baixa', 'Baixa registrada', 'Baixa registrada', 'Lançamento substituído', 'Lançamento registrado']);
  assert.match(history[3].detail ?? '', /^De R\$\s100 para R\$\s120 · Contraparte, Valor$/);
  assert.deepEqual([history[3].amounts, history[3].party], [[100, 120], true]);
  assert.deepEqual(settlement, { created_at: '2026-12-03T12:00:00Z', user_id: 'ana', due: '2027-01-10' });
  assert.deepEqual(own, { description: 'Pagamento', total: 120, paid: 20, balance: 100 });
  // Só a parcela intacta do próprio lançamento pode ter valor e vencimento ajustados.
  const other = { ...title, id: 'outro', finance_entry_id: 'outro', installments: [{ ...open, id: 'de-outro' }] };
  const parts = summarizeActivity(row, [{ ...title, installments: [installment, open] }, other], [], order).schedule!.installments;
  assert.deepEqual(parts.filter(p => p.adjustable).map(p => p.id), ['aberta']);
  assert.deepEqual(parts.filter(p => p.own).map(p => p.id), ['parcela', 'aberta']);
  const pending = summarizeActivity({ ...row, id: 'parcela', settlement_id: null, realized: false }, [title], []);
  assert.equal(pending.schedule?.remaining, 100);
  assert.equal(pending.schedule?.installments[0].current, true);
  assert.deepEqual(pending.adjustments, []);

  // Parcela com ajuste ativo fica fora do reparcelamento; o abatimento do ajuste não aparece duas vezes no histórico.
  const line = {
    ...event, id: 'l1', created_at: '2026-12-07T12:00:00Z', removed_at: null, removed_by: null, settlement_id: 'desc',
    kind: 'discount' as const, mode: 'percent' as const, informed: 10, amount: 12, brand_id: null, card_installments: null,
  };
  const discount = { ...event, id: 'desc', created_at: '2026-12-07T12:00:00Z', kind: 'adjustment', amount: 12, replaced: false, reversal_of: null };
  const touched = { ...open, id: 'tocada', adjusted_value: 12, balance: 108, finance_adjustments: [line, { ...line, id: 'l2', settlement_id: null, removed_at: '2026-12-08T12:00:00Z', removed_by: 'bia' }] };
  const withLine = summarizeActivity({ ...row, id: 'tocada', settlement_id: null, realized: false },
    [{ ...title, installments: [installment, open, touched], settlements: [discount, { ...discount, id: 'velha', kind: 'payment', replaced: true }] }], []);
  assert.deepEqual(withLine.schedule?.installments.filter(p => p.open).map(p => p.id), ['parcela', 'aberta']);
  assert.deepEqual(withLine.adjustments.map(l => [l.id, l.removable]), [['l1', true]]);
  assert.deepEqual(withLine.history.map(e => [e.label, e.user_id]), [['Desconto removido', 'bia'], ['Desconto lançado', 'ana'], ['Desconto lançado', 'ana'], ['Lançamento registrado', 'ana']]);
  // Na baixa, os descontos dela podem ser removidos; os da parcela, não.
  const paid = summarizeActivity(row, [title], [], order, [{ ...line, movement_id: 'caixa' }, { ...line, id: 'l3', movement_id: 'outro' }]);
  assert.deepEqual(paid.adjustments.map(l => [l.id, l.removable]), [['l1', true]]);
});

test('parcelas digitadas: divide centavos, mantém a proporção, repete o vencimento e confere a soma', () => {
  const start = { key: 0, due: '2027-01-31', amount: '' };
  const three = splitEvenly(addPart(addPart([start])), 100);
  assert.deepEqual(planPayload(three), [{ amount: 33.34, due: '2027-01-31' }, { amount: 33.33, due: '2027-02-28' }, { amount: 33.33, due: '2027-03-31' }]);
  assert.equal(checkPlan(three, 100).problem, null);
  assert.match(checkPlan(three, 120).problem ?? '', /^Faltam R\$\s20 /);
  assert.match(checkPlan(three, 90).problem ?? '', /R\$\s10 a mais/);
  assert.match(checkPlan([{ ...start, due: '' }], 100).problem ?? '', /vencimento/);
  const uneven = scaleTo([{ ...start, amount: '100' }, { key: 1, due: '2027-02-10', amount: '50' }], 100);
  assert.deepEqual(planPayload(uneven).map(p => p.amount), [66.67, 33.33]);
  assert.equal(planTotal(uneven), 100);
  const moved = monthlyFrom([start, { key: 1, due: '2027-02-10', amount: '' }, { key: 2, due: '', amount: '' }], 1);
  assert.deepEqual(moved.map(p => p.due), ['2027-01-31', '2027-02-10', '2027-03-10']);
  // Menos centavos do que parcelas não tem divisão possível
  assert.ok(checkPlan(splitEvenly(three, 0.02), 0.02).problem);
});

test('taxa da maquineta: tabela da bandeira, correção à mão e desconto ao cliente', () => {
  const visa = { id: 'v', name: 'Visa', account_id: 'a', method_id: 'm', fees: [2.5, null, 4.99], active: true };
  assert.deepEqual(brandsFor([visa, { ...visa, id: 'x', active: false }], 'a', 'm').map(b => b.id), ['v']);
  assert.equal(brandsFor([visa], 'a', 'outra').length, 0);
  const card = feeOf({ ...emptyFee, brandId: 'v', card: '3' }, 1000, [visa]);
  assert.deepEqual([card.discount, card.net], [49.9, 950.1]);
  assert.deepEqual(card.line, { kind: 'fee', mode: 'percent', value: 4.99, brand_id: 'v', card_installments: 3 });
  assert.match(feeOf({ ...emptyFee, brandId: 'v' }, 1000, [visa], 2).problem ?? '', /2x/);
  const fixed = feeOf({ ...emptyFee, brandId: 'v', net: '940' }, 1000, [visa]);
  assert.deepEqual(fixed.line, { kind: 'fee', mode: 'fixed', value: 60, brand_id: 'v', card_installments: 1 });
  assert.deepEqual(feeOf({ ...emptyFee, on: true, net: '950', kind: 'discount' }, 1000, []).line, { kind: 'discount', mode: 'fixed', value: 50 });
  assert.equal(feeOf({ ...emptyFee, on: true }, 1000, []).line, undefined);
  assert.ok(feeOf({ ...emptyFee, on: true, net: '1200' }, 1000, []).problem);
  assert.equal(feeOf(emptyFee, 1000, [visa]).line, undefined);
  assert.equal(lineAmount('percent', 0.5, 201), 1.01, '1,005 arredonda para cima, como no banco');
});

test('composição do valor: da face ao líquido, na baixa e na parcela em aberto', () => {
  const part = { original_value: 110, added_value: 10, adjusted_value: 5, paid_value: 0, balance: 105 };
  assert.deepEqual(composition({ amount: 105, gross_amount: 105, realized: false }, [part]), { face: 100, added: 10, charged: 110, discounts: 5, paid: 0, open: 0, net: 105 });
  const settled = { ...part, paid_value: 60, balance: 45 };
  assert.deepEqual(composition({ amount: 60, gross_amount: 65, realized: true }, [settled]), { face: 100, added: 10, charged: 110, discounts: 5, paid: 0, open: 45, net: 60 });
  const direct = composition({ amount: 950, gross_amount: 1000, realized: true }, []);
  assert.deepEqual([direct.face, direct.discounts, direct.net], [1000, 50, 950]);
});

test('documento relacionado: só o preenchido é enviado e a comparação ignora a formatação', () => {
  assert.equal(documentPayload(null), null);
  const draft = { ...documentDraft(), type_id: 'nf', number: ' 12 ', amount: '1.500,00' };
  assert.deepEqual(documentPayload(draft), { type_id: 'nf', number: '12', amount: 1500 });
  assert.ok(sameDocument(documentDraft(documentPayload(draft)), draft));
  assert.ok(!sameDocument(draft, null));
});

test('pagador ou recebedor: cadastro ou avulso com nome e CPF, nunca os dois', () => {
  const none = { customer_id: null, supplier_id: null, linked_user_id: null, party_name: null, party_document: null };
  assert.deepEqual(partyColumns(null), none);
  assert.deepEqual(partyColumns({ kind: 'supplier', id: 's1', name: 'RukaEnvia' }), { ...none, supplier_id: 's1' });
  const loose = { kind: 'loose' as const, name: ' João ', document: '52998224725' };
  assert.deepEqual(partyColumns(loose), { ...none, party_name: 'João', party_document: '529.982.247-25' });
  assert.deepEqual(partyOf({ ...partyColumns(loose), party: 'João' }), { kind: 'loose', name: 'João', document: '529.982.247-25' });
  assert.deepEqual(partyOf({ ...none, customer_id: 'c1', party: 'Carlos' }), { kind: 'customer', id: 'c1', name: 'Carlos' });
  assert.equal(partyOf({ ...none, party: 'Nome digitado no pedido' }), null);
  assert.ok(sameParty(loose, { ...loose, name: 'João', document: '529.982.247-25' }));
  assert.ok(!sameParty(loose, null));
  const user = { kind: 'user' as const, id: 'u1', name: 'Bia' };
  assert.deepEqual(partyColumns(user), { ...none, linked_user_id: 'u1' });
  assert.equal(partyOf({ ...none, linked_user_id: 'u1', party: null })?.kind, 'user');
  assert.equal(partyOf({ ...none, linked_user_id: 'u1', supplier_id: 's1', party: 'RukaEnvia' })?.kind, 'supplier', 'usuário que pagou a conta do fornecedor');
  assert.ok(!sameParty(user, { ...user, id: 'u2' }));
  assert.equal(partyProblem(loose), null);
  assert.equal(partyProblem({ ...loose, document: '' }), null);
  assert.match(partyProblem({ ...loose, name: ' ' }) ?? '', /nome/);
  assert.match(partyProblem({ ...loose, document: '111.111.111-11' }) ?? '', /^CPF/);
  assert.match(partyProblem({ ...loose, document: '11.222.333/0001-82' }) ?? '', /^CNPJ/);
  // Desvincular não apaga quem pagou; um documento que não seria aceito fica de fora
  assert.deepEqual(unlinked({ kind: 'customer', id: 'c1', name: 'Carlos', document: '52998224725' }), { kind: 'loose', name: 'Carlos', document: '529.982.247-25' });
  assert.deepEqual(unlinked({ kind: 'supplier', id: 's1', name: 'RukaEnvia', document: 'JP-123' }), { kind: 'loose', name: 'RukaEnvia', document: '' });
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
