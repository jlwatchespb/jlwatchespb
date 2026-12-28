// tests/unit/domain.test.ts
// Testes offline das regras de domínio deste ciclo: renegociação, escolha do
// estorno e tradução dos formulários manuais em DealCommand.

import assert from 'assert';
import { planRenegotiation } from '../../src/lib/domain/financial-operations';
import { pickSettlement, ReversibleSettlement } from '../../src/lib/domain/financial-target-resolver';
import { buildManualSaleCommand, buildManualTradeCommand } from '../../src/lib/domain/manual-deal-commands';
import { buildDealCommand } from '../../src/lib/ai/command-builder';
import { validateDealBalance } from '../../src/lib/finance/deal-balance';
import { confirmationAnswer, describeForReadback } from '../../src/lib/ai/readback';
import { estimateCostUSD } from '../../src/lib/observability/telemetry';

const tests: Array<[string, () => void | Promise<void>]> = [];
const test = (name: string, fn: () => void | Promise<void>) => tests.push([name, fn]);

test('estimativa de GPT-5.4 Mini usa preço explícito e aceita override', () => {
  const previousInput = process.env.LLM_PRICE_INPUT_PER_1M;
  const previousOutput = process.env.LLM_PRICE_OUTPUT_PER_1M;
  delete process.env.LLM_PRICE_INPUT_PER_1M;
  delete process.env.LLM_PRICE_OUTPUT_PER_1M;
  try {
    assert.strictEqual(estimateCostUSD({ model: 'gpt-5.4-mini', promptTokens: 1_000_000,
      completionTokens: 1_000_000 }), 5.25);
    process.env.LLM_PRICE_INPUT_PER_1M = '1';
    process.env.LLM_PRICE_OUTPUT_PER_1M = '2';
    assert.strictEqual(estimateCostUSD({ model: 'gpt-5.4-mini', promptTokens: 1_000_000,
      completionTokens: 1_000_000 }), 3);
  } finally {
    if (previousInput === undefined) delete process.env.LLM_PRICE_INPUT_PER_1M;
    else process.env.LLM_PRICE_INPUT_PER_1M = previousInput;
    if (previousOutput === undefined) delete process.env.LLM_PRICE_OUTPUT_PER_1M;
    else process.env.LLM_PRICE_OUTPUT_PER_1M = previousOutput;
  }
});

// ------------------------------------------------------------------ renegociação

test('renegociação: conta precisa fechar; só quantidade divide; só valor precisa dividir exato', () => {
  assert.deepStrictEqual(planRenegotiation(200000, 4, 50000), { ok: true, count: 4, amountCents: 50000 });
  assert.deepStrictEqual(planRenegotiation(200000, 4, 40000), { ok: false, reason: 'mismatch' });
  assert.deepStrictEqual(planRenegotiation(200000, 3), { ok: true, count: 3 });
  assert.deepStrictEqual(planRenegotiation(200000, undefined, 50000), { ok: true, count: 4, amountCents: 50000 });
  assert.deepStrictEqual(planRenegotiation(200000, undefined, 30000), { ok: false, reason: 'not_divisible' });
  assert.deepStrictEqual(planRenegotiation(200000), { ok: false, reason: 'missing_count' });
});

// ------------------------------------------------------------------ estorno

test('estorno: com valor filtra pelo valor; sem valor só vale operação desta conversa; vários → pergunta', () => {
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

// ------------------------------------------------------------------ manual = voz

test('formulário manual gera o mesmo DealCommand financeiro que a voz (troca parcelada)', () => {
  const manual = buildManualTradeCommand({
    customerId: 'c1', itemOutId: 'i1', itemIn: { name: 'Bros', evaluatedValue: 15000 }, tradeBalance: 11000, direction: 'received',
    immediateCash: 3000, immediatePaymentMethod: 'pix', installments: { count: 4, value: 2000, dueDay: 15 },
  });
  assert.ok(manual.ok);
  const voice = buildDealCommand({
    intent: 'create_trade', counterparty: { name: 'Carlos' }, itemOut: 'XRE', itemIn: 'Bros', totalValue: 26000, itemInValue: 15000,
    direction: 'inflow', tradeBalance: 11000, cashIn: 3000, paymentMethod: 'pix', receivable: 8000, installmentsCount: 4, installmentAmount: 2000,
    dueDay: 15, scheduleRule: { type: 'monthly_day', firstDueDate: '2026-10-15', dayOfMonth: 15 },
    requiresConfirmation: false, missingInformation: [], ambiguities: [], rawText: '', normalizedText: '',
  });
  assert.strictEqual(voice.status, 'ok');
  if (!manual.ok || voice.status !== 'ok') return;
  const shape = (c: typeof manual.command) => ({
    out: c.itemsOut.map((i) => i.negotiatedValue),
    in: c.itemsIn.map((i) => i.negotiatedValue),
    cashIn: c.cashIn.map((m) => [m.amount, m.method]),
    rec: c.receivables.map((r) => [r.totalAmount, r.installments?.count, r.installments?.installmentAmount, r.installments?.dueDayOfMonth]),
  });
  assert.deepStrictEqual(shape(manual.command), shape(voice.command));
  assert.ok(validateDealBalance(manual.command).isBalanced);
});

test('formulário manual rejeita parcelas que não fecham e volta paga maior que o item', () => {
  assert.strictEqual(buildManualSaleCommand({ customerId: 'c', itemId: 'i', totalValue: 1000, cashInflow: 400, receivable: { totalAmount: 600, installmentsCount: 3, installmentValue: 150 } }).ok, false);
  assert.strictEqual(buildManualTradeCommand({ customerId: 'c', itemOutId: 'i', itemIn: { name: 'X', evaluatedValue: 100 }, tradeBalance: 500, direction: 'paid' }).ok, false);
  assert.ok(buildManualSaleCommand({ customerId: 'c', itemId: 'i', totalValue: 1000, cashInflow: 400, receivable: { totalAmount: 600, installmentsCount: 3, installmentValue: 200 } }).ok);
});

test('leitura de volta: sim/não curtos; frase nova não é resposta', () => {
  assert.strictEqual(confirmationAnswer('Sim'), 'yes');
  assert.strictEqual(confirmationAnswer('isso mesmo, pode lançar'), 'yes');
  assert.strictEqual(confirmationAnswer('Não, tá errado'), 'no');
  assert.strictEqual(confirmationAnswer('Não'), 'no');
  assert.strictEqual(confirmationAnswer('O Carlos pagou 300 no pix agora mesmo'), null);
  const text = describeForReadback({ intent: 'create_sale', item: 'iPhone 11', counterparty: { name: 'Adriana' }, totalValue: 4200, cashIn: 4200, paymentMethod: 'pix',
    requiresConfirmation: false, missingInformation: [], ambiguities: [], rawText: '', normalizedText: '' });
  assert.strictEqual(text, 'Entendi: venda de iPhone 11 para Adriana por R$ 4.200, entrou R$ 4.200 no Pix. Confirma?');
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
