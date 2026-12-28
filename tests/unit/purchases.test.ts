// Contas de importação conferidas com a planilha da loja (frete somado uma vez só) e validações do pedido.
import assert from 'node:assert/strict';
import { lineCost, purchaseError, purchaseTotals, serviceFromPercent, splitByPayers, yenToCents, type PurchaseInput, type PurchaseLine } from '../../src/lib/domain/purchases';
import { parseRateInput } from '../../src/lib/format';

const line = (over: Partial<PurchaseLine> = {}): PurchaseLine => ({
  brand: 'Seiko', model: 'SBTR021 Crono', color: null, quantity: 1, declaredYen: 4220, watchYen: 24035, servicePercent: null, serviceYen: 2500,
  freightYen: 1370, importTax: 149.84, targetSalePrice: 2500, payers: [], ...over,
});
const order = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({
  orderedOn: '2026-11-30', expectedOn: '2027-01-01', origin: null, shippingMethod: null, exchangeRate: 0.035, notes: null, items: [line()], ...over,
});

// Planilha: total com imposto menos o frete repetido (1370 × 0,035 = 47,95)
for (const [watchYen, serviceYen, sheetTotal] of [[24035, 2500, 1174.465], [20900, 2500, 1064.74], [20900, 3135, 1086.965], [29700, 4455, 1441.165]]) {
  const cost = lineCost(line({ watchYen, serviceYen }), 0.035);
  assert.ok(Math.abs(cost.total - (sheetTotal - 47.95)) <= 0.011, `${watchYen}: ${cost.total}`);
}
assert.deepEqual(lineCost(line(), 0.035), { watch: 841.23, service: 87.5, freight: 47.95, importTax: 149.84, withoutTax: 976.68, total: 1126.52, profit: 1373.48 });
assert.equal(lineCost(line({ targetSalePrice: null }), 0.035).profit, null);
assert.equal(serviceFromPercent(20900, 15), 3135);
assert.equal(serviceFromPercent(29700, 15), 4455);
assert.equal(yenToCents(1, 0.005), 1, 'meio centavo arredonda para cima, como no banco');

const totals = purchaseTotals([line({ quantity: 2, payers: [{ name: 'Ana', percent: 50 }, { name: 'Bia', percent: 50 }] }), line({ targetSalePrice: null, payers: [{ name: 'ana ', percent: 100 }] })], 0.035);
assert.deepEqual([totals.units, totals.cost, totals.sale, totals.profit, totals.unpriced], [3, 3379.56, 5000, 2746.96, 1]);
assert.deepEqual(totals.payers, [{ name: 'Ana', amount: 2253.04 }, { name: 'Bia', amount: 1126.52 }]);
const thirds = splitByPayers(100, [{ name: 'a', percent: 33.33 }, { name: 'b', percent: 33.33 }, { name: 'c', percent: 33.34 }]);
assert.equal(Math.round(thirds.reduce((acc, p) => acc + p.amount * 100, 0)), 10000, 'nenhum centavo some na divisão');

assert.equal(purchaseError(order()), null);
assert.match(purchaseError(order({ expectedOn: '2026-01-28' }))!, /previsão de entrega/);
assert.match(purchaseError(order({ exchangeRate: 35 }))!, /cotação/);
assert.match(purchaseError(order({ items: [] }))!, /pelo menos um relógio/);
assert.match(purchaseError(order({ items: [line(), line({ model: ' ' })] }))!, /^Relógio 2: informe marca e modelo/);
assert.match(purchaseError(order({ items: [line({ watchYen: NaN })] }))!, /valor do relógio/);
assert.match(purchaseError(order({ items: [line({ servicePercent: NaN })] }))!, /taxa de serviço/);
assert.match(purchaseError(order({ items: [line({ quantity: 0 })] }))!, /quantidade/);
assert.match(purchaseError(order({ items: [line({ payers: [{ name: 'Ana', percent: 60 }] })] }))!, /soma 60%/);
assert.deepEqual([parseRateInput('0,035'), parseRateInput('0.0352'), parseRateInput('0'), parseRateInput('abc')], [0.035, 0.0352, null, null]);
console.log('Compras: contas da planilha, divisão e validações conferidas.');
