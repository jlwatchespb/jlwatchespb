// Contas conferidas com a planilha da loja (frete somado uma vez só), outras moedas e validações do pedido.
import assert from 'node:assert/strict';
import { convertToCents, lineCost, purchaseError, purchaseTotals, serviceFromPercent, splitByPayers, type PurchaseInput, type PurchaseLine } from '../../src/lib/domain/purchases';
import { COUNTRIES, CURRENCIES, currencyOfCountry, findCurrency, formatCurrency } from '../../src/lib/currencies';
import { itemTypeOptions, type ItemType } from '../../src/lib/domain/item-types';
import { parseRateInput } from '../../src/lib/format';

const line = (over: Partial<PurchaseLine> = {}): PurchaseLine => ({
  itemType: 'relogio', brand: 'Seiko', model: 'SBTR021 Crono', color: null, quantity: 1, declaredValue: 4220, unitValue: 24035, servicePercent: null, serviceValue: 2500,
  freightValue: 1370, importTax: 149.84, targetSalePrice: 2500, payers: [], ...over,
});
const order = (over: Partial<PurchaseInput> = {}): PurchaseInput => ({
  orderedOn: '2026-11-30', expectedOn: '2027-01-01', originCountry: 'Japão', origin: null, shippingMethod: null, currency: 'JPY', exchangeRate: 0.035, notes: null, items: [line()], ...over,
});

// Planilha: total com imposto menos o frete repetido (1370 × 0,035 = 47,95)
for (const [unitValue, serviceValue, sheetTotal] of [[24035, 2500, 1174.465], [20900, 2500, 1064.74], [20900, 3135, 1086.965], [29700, 4455, 1441.165]]) {
  const cost = lineCost(line({ unitValue, serviceValue }), 0.035);
  assert.ok(Math.abs(cost.total - (sheetTotal - 47.95)) <= 0.011, `${unitValue}: ${cost.total}`);
}
assert.deepEqual(lineCost(line(), 0.035), { goods: 841.23, service: 87.5, freight: 47.95, importTax: 149.84, withoutTax: 976.68, total: 1126.52, profit: 1373.48 });
assert.equal(lineCost(line({ targetSalePrice: null }), 0.035).profit, null);
assert.equal(serviceFromPercent(20900, 15, 'JPY'), 3135);
assert.equal(serviceFromPercent(29700, 15, 'JPY'), 4455);
assert.equal(serviceFromPercent(10.15, 15, 'USD'), 1.52, 'dólar tem centavos');
assert.equal(convertToCents(1, 0.005), 1, 'meio centavo arredonda para cima, como no banco');
assert.equal(convertToCents(1_000_000, 0.00021537), 21537, 'moeda fraca usa todas as casas da cotação');
assert.equal(lineCost(line({ unitValue: 100, serviceValue: 0, freightValue: 12.5, importTax: 50 }), 5.4321).total, 661.11);

const totals = purchaseTotals([line({ quantity: 2, payers: [{ name: 'Ana', percent: 50 }, { name: 'Bia', percent: 50 }] }), line({ targetSalePrice: null, payers: [{ name: 'ana ', percent: 100 }] })], 0.035);
assert.deepEqual([totals.units, totals.cost, totals.sale, totals.profit, totals.unpriced], [3, 3379.56, 5000, 2746.96, 1]);
assert.deepEqual(totals.payers, [{ name: 'Ana', amount: 2253.04 }, { name: 'Bia', amount: 1126.52 }]);
const thirds = splitByPayers(100, [{ name: 'a', percent: 33.33 }, { name: 'b', percent: 33.33 }, { name: 'c', percent: 33.34 }]);
assert.equal(Math.round(thirds.reduce((acc, p) => acc + p.amount * 100, 0)), 10000, 'nenhum centavo some na divisão');

assert.equal(purchaseError(order()), null);
assert.match(purchaseError(order({ expectedOn: '2026-01-28' }))!, /previsão de entrega/);
assert.match(purchaseError(order({ exchangeRate: 35 }))!, /cotação/);
assert.equal(purchaseError(order({ originCountry: 'Estados Unidos', currency: 'USD', exchangeRate: 5.43 })), null);
assert.equal(purchaseError(order({ originCountry: 'Brasil', currency: 'BRL', exchangeRate: 1 })), null);
assert.match(purchaseError(order({ originCountry: 'Brasil', currency: 'BRL', exchangeRate: 2 }))!, /não usa cotação/);
assert.match(purchaseError(order({ originCountry: ' ' }))!, /país/);
assert.match(purchaseError(order({ currency: '' }))!, /moeda/);
assert.equal(purchaseError(order({ items: [line({ brand: null, itemType: 'peca' })] })), null, 'marca é opcional');
assert.match(purchaseError(order({ items: [line({ itemType: '' })] }))!, /^Mercadoria 1: escolha o tipo/);
assert.equal(purchaseError(order({ items: [line({ itemId: 'x', itemName: 'Relógio', itemType: '', model: '' })] })), null, 'mercadoria cadastrada já tem tipo e nome');
assert.match(purchaseError(order({ items: [] }))!, /pelo menos uma mercadoria/);
assert.match(purchaseError(order({ items: [line(), line({ model: ' ' })] }))!, /^Mercadoria 2: informe o modelo/);
assert.match(purchaseError(order({ items: [line({ unitValue: NaN })] }))!, /valor da mercadoria/);
assert.match(purchaseError(order({ items: [line({ servicePercent: NaN })] }))!, /taxa de serviço/);
assert.match(purchaseError(order({ items: [line({ quantity: 0 })] }))!, /quantidade/);
assert.match(purchaseError(order({ items: [line({ payers: [{ name: 'Ana', percent: 60 }] })] }))!, /soma 60%/);
assert.deepEqual([parseRateInput('0,035'), parseRateInput('0.0352'), parseRateInput('0'), parseRateInput('abc')], [0.035, 0.0352, null, null]);

assert.ok(COUNTRIES.every((c) => findCurrency(currencyOfCountry(c)!)), 'todo país da lista tem moeda conhecida');
assert.equal(new Set(CURRENCIES.map((c) => c.code)).size, CURRENCIES.length);
assert.deepEqual([currencyOfCountry(' japao'), currencyOfCountry('Suíça'), currencyOfCountry('Atlântida')], ['JPY', 'CHF', undefined]);
assert.deepEqual([formatCurrency(24035, 'JPY'), formatCurrency(120.5, 'USD')], ['¥ 24.035', 'US$ 120,50']);

const types: ItemType[] = [{ code: 'a', name: 'A', fields: [], costTypes: [], active: true }, { code: 'b', name: 'B', fields: [], costTypes: [], active: false }];
assert.deepEqual(itemTypeOptions(types).map((o) => o.value), ['a'], 'tipo desativado sai das escolhas');
assert.deepEqual(itemTypeOptions(types, 'b').map((o) => o.value), ['a', 'b'], 'mas continua onde já é usado');
console.log('Compras: contas da planilha, divisão e validações conferidas.');
