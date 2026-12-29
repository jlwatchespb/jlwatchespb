import { pickCandidates, matchCandidateAnswer } from '../../src/lib/domain/entity-resolver';
import { pickInstallment, type OpenInstallment } from '../../src/lib/domain/financial-target-resolver';
import assert from 'assert';
import { planRenegotiation } from '../../src/lib/domain/financial-operations';
import { pickSettlement, ReversibleSettlement } from '../../src/lib/domain/financial-target-resolver';
import { buildManualSaleCommand, buildManualTradeCommand } from '../../src/lib/domain/manual-deal-commands';
import { validateDealBalance } from '../../src/lib/finance/deal-balance';

const tests: Array<[string, () => void | Promise<void>]> = [];
const test = (name: string, fn: () => void | Promise<void>) => tests.push([name, fn]);

test('homônimos: "João" com Silva e Santos é ambíguo; nome exato resolve', () => {
  const rows = [{ id: '1', name: 'João Silva' }, { id: '2', name: 'João Santos' }];
  assert.strictEqual(pickCandidates('João', rows).status, 'ambiguous');
  assert.strictEqual(pickCandidates('joao santos', rows).matches[0]?.id, '2');
  assert.strictEqual(pickCandidates('Maria', rows).status, 'not_found');
});

test('itens: "iPhone 13" é ambíguo entre Preto e Azul; "13" não casa com "130"', () => {
  const rows = [{ id: 'p', name: 'iPhone 13 Preto' }, { id: 'a', name: 'iPhone 13 Azul' }, { id: 't', name: 'Titan 130' }];
  const r = pickCandidates('iPhone 13', rows);
  assert.strictEqual(r.status, 'ambiguous');
  assert.strictEqual(r.matches.length, 2);
  assert.strictEqual(pickCandidates('titan 13', rows).status, 'not_found');
});

test('resposta à desambiguação: nome, token distintivo e ordinal', () => {
  const c = [{ id: 'p', name: 'iPhone 13 Preto' }, { id: 'a', name: 'iPhone 13 Azul' }];
  assert.strictEqual(matchCandidateAnswer('o azul', c)?.id, 'a');
  assert.strictEqual(matchCandidateAnswer('o primeiro', c)?.id, 'p');
  assert.strictEqual(matchCandidateAnswer('sei lá', c), null);
});

test('parcela alvo: "primeira" é a nº 1; parcela já paga não é escolhida silenciosamente', () => {
  const insts: OpenInstallment[] = [1, 2, 3].map((n) => ({
    id: `i${n}`, number: n, totalInstallments: 3, originalValue: 100, balance: n === 1 ? 0 : 100, dueDate: `2026-1${n}-15`, status: n === 1 ? 'paid' : 'pending',
  }));
  assert.ok(pickInstallment(insts, 'first').error, 'primeira já paga → pergunta');
  assert.strictEqual(pickInstallment(insts, 'next').installment?.id, 'i2');
  assert.strictEqual(pickInstallment(insts, 3).installment?.id, 'i3');
  assert.strictEqual(pickInstallment(insts, undefined).installment, undefined);
});


test('renegociação: conta precisa fechar; só quantidade divide; só valor precisa dividir exato', () => {
  assert.deepStrictEqual(planRenegotiation(200000, 4, 50000), { ok: true, count: 4, amountCents: 50000 });
  assert.deepStrictEqual(planRenegotiation(200000, 4, 40000), { ok: false, reason: 'mismatch' });
  assert.deepStrictEqual(planRenegotiation(200000, 3), { ok: true, count: 3 });
  assert.deepStrictEqual(planRenegotiation(200000, undefined, 50000), { ok: true, count: 4, amountCents: 50000 });
  assert.deepStrictEqual(planRenegotiation(200000, undefined, 30000), { ok: false, reason: 'not_divisible' });
  assert.deepStrictEqual(planRenegotiation(200000), { ok: false, reason: 'missing_count' });
});

// ------------------------------------------------------------------ estorno

test('estorno: com valor filtra pelo valor; sem valor só vale operação recente; vários → pergunta', () => {
  const now = Date.parse('2026-09-23T15:00:00Z');
  const s = (id: string, amount: number, minutesAgo: number, kind: 'payment' | 'adjustment' = 'payment'): ReversibleSettlement => ({
    id, kind, amount, receivableId: 'r', createdAt: new Date(now - minutesAgo * 60_000).toISOString(),
  });
  const rows = [s('a', 500, 5), s('b', 500, 600), s('c', 1000, 3000, 'adjustment')];

  assert.strictEqual(pickSettlement(rows, { amount: 1000 }, now).status, 'resolved');
  assert.strictEqual(pickSettlement(rows, { amount: 500 }, now).status, 'ambiguous');
  const recent = pickSettlement(rows, {}, now);
  assert.strictEqual(recent.status === 'resolved' && recent.settlement.id, 'a');
  assert.strictEqual(pickSettlement(rows, { amount: 700 }, now).status, 'not_found');
  assert.strictEqual(pickSettlement(rows, { kind: 'adjustment' }, now).status, 'not_found', 'abatimento antigo sem valor não é adivinhado');
});

// ------------------------------------------------------------------ formulários manuais

test('formulário manual gera um negócio balanceado (troca parcelada)', () => {
  const manual = buildManualTradeCommand({
    customerId: 'c1', itemOutId: 'i1', itemIn: { name: 'Bros', evaluatedValue: 15000 }, tradeBalance: 11000, direction: 'received',
    immediateCash: 3000, immediatePaymentMethod: 'pix', installments: { count: 4, value: 2000, dueDay: 15 },
  });
  assert.ok(manual.ok);
  const shape = (c: typeof manual.command) => ({
    out: c.itemsOut.map((i) => i.negotiatedValue),
    in: c.itemsIn.map((i) => i.negotiatedValue),
    cashIn: c.cashIn.map((m) => [m.amount, m.method]),
    rec: c.receivables.map((r) => [r.totalAmount, r.installments?.count, r.installments?.installmentAmount, r.installments?.dueDayOfMonth]),
  });
  assert.deepStrictEqual(shape(manual.command), { out: [26000], in: [15000], cashIn: [[3000, 'pix']], rec: [[8000, 4, 2000, 15]] });
  assert.ok(validateDealBalance(manual.command).isBalanced);
});

test('formulário manual rejeita parcelas que não fecham e volta paga maior que o item', () => {
  assert.strictEqual(buildManualSaleCommand({ customerId: 'c', itemId: 'i', totalValue: 1000, cashInflow: 400, receivable: { totalAmount: 600, installmentsCount: 3, installmentValue: 150 } }).ok, false);
  assert.strictEqual(buildManualTradeCommand({ customerId: 'c', itemOutId: 'i', itemIn: { name: 'X', evaluatedValue: 100 }, tradeBalance: 500, direction: 'paid' }).ok, false);
  assert.ok(buildManualSaleCommand({ customerId: 'c', itemId: 'i', totalValue: 1000, cashInflow: 400, receivable: { totalAmount: 600, installmentsCount: 3, installmentValue: 200 } }).ok);
});

(async () => {
  let failed = 0;
  console.log('\nTESTES UNITÁRIOS DE DOMÍNIO\n───────────────────────────');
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
