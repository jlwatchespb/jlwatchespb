// tests/e2e/purchases.e2e.ts
// Compras contra o Supabase real: pedido com várias mercadorias, tipos, moedas, status, entrada única no estoque e permissões.

import assert from 'assert';
import { anonClient, createTestUser, run, sql, test, TestUser } from './helpers';
import { getPurchase, lineCost, listPurchases, purchaseTotals, savePurchase, setPurchaseStatus, stockPurchase, type PurchaseInput, type PurchaseLine } from '../../src/lib/domain/purchases';
import { listItemTypes, saveItemType, setItemTypeActive } from '../../src/lib/domain/item-types';
import { getDashboard, getItemDetail } from '../../src/lib/domain/app-data';

let ana: TestUser;
let bia: TestUser;
let inactive: TestUser;
let id = '';

const line = (over: Partial<PurchaseLine> = {}): PurchaseLine => ({
  itemType: 'relogio', brand: 'Seiko', model: 'SBTR021 Crono', color: 'Couro preto', quantity: 1, declaredValue: 4220, unitValue: 24035, servicePercent: null, serviceValue: 2500,
  freightValue: 1370, importTax: 149.84, targetSalePrice: 2500, payers: [{ name: 'Sócio', percent: 100 }], ...over,
});
const order = (items: PurchaseLine[]): PurchaseInput => ({
  orderedOn: '2026-11-30', expectedOn: '2027-01-01', originCountry: 'Japão', origin: 'RukaEnvia', shippingMethod: 'Air Packet', currency: 'JPY', exchangeRate: 0.035, notes: null, items,
});
const inStock = async () => (await sql<{ n: number }>('SELECT count(*)::int AS n FROM items WHERE purchase_item_id IS NOT NULL'))[0].n;

test('pedido guarda várias mercadorias; o colega lê os mesmos dados e os números são sequenciais', async () => {
  [ana, bia] = [await createTestUser('compra-a'), await createTestUser('compra-b')];
  inactive = await createTestUser('compra-inativo', {}, { active: false });
  const res = await savePurchase(ana.client, order([line(), line({ model: 'SBTR015 Crono', unitValue: 20900, servicePercent: 15, serviceValue: 0, quantity: 2, targetSalePrice: null })]));
  assert.ok(res.ok, !res.ok ? res.error : '');
  id = res.ok ? res.purchaseId : '';
  const saved = (await getPurchase(bia.client, id))!;
  assert.deepStrictEqual([saved.status, saved.items.length, saved.items[1].serviceValue, saved.items[1].servicePercent, saved.items[0].declaredValue], ['pedido', 2, 3135, 15, 4220]);
  assert.deepStrictEqual(saved.items[0].payers, [{ name: 'Sócio', percent: 100 }]);

  const both = await Promise.all([savePurchase(ana.client, order([line()])), savePurchase(bia.client, order([line()]))]);
  assert.ok(both.every((r) => r.ok), 'dois pedidos ao mesmo tempo');
  const numbers = (await listPurchases(ana.client)).map((p) => p.number);
  assert.deepStrictEqual(numbers, [saved.number + 2, saved.number + 1, saved.number]);
});

test('entrada no estoque só com o pedido concluído; até lá o pedido pode ser corrigido', async () => {
  const early = await stockPurchase(ana.client, id);
  assert.ok(!early.ok && /concluído/.test(early.error));
  for (const status of ['enviado', 'alfandega', 'concluida'] as const) assert.ok((await setPurchaseStatus(bia.client, id, status)).ok, status);
  assert.ok((await getPurchase(ana.client, id))!.receivedOn, 'data de recebimento gravada');
  const current = (await getPurchase(ana.client, id))!;
  const edited = await savePurchase(bia.client, { ...current, items: current.items.map((i, n) => (n === 1 ? { ...i, importTax: 160.5 } : i)) }, id);
  assert.ok(edited.ok, 'taxa cobrada na chegada ainda pode ser ajustada');
  assert.strictEqual((await getPurchase(ana.client, id))!.items[1].importTax, 160.5);
  assert.strictEqual(await inStock(), 0);
});

test('entrada cria uma mercadoria por unidade com o custo das taxas; dois toques não duplicam', async () => {
  const before = (await getDashboard(ana.client))!;
  const results = await Promise.all([stockPurchase(ana.client, id), stockPurchase(bia.client, id)]);
  assert.deepStrictEqual(results.map((r) => r.ok).sort(), [false, true], 'só uma entrada vale');
  assert.strictEqual(await inStock(), 3);

  const purchase = (await getPurchase(ana.client, id))!;
  assert.ok(purchase.stockedAt);
  assert.deepStrictEqual(purchase.items.map((i) => i.stockItems.length), [1, 2]);
  const detail = (await getItemDetail(ana.client, purchase.items[0].stockItems[0].id))!;
  assert.deepStrictEqual([detail.item.name, detail.item.category, detail.item.identifier, detail.item.status, detail.item.acquisitionCost, detail.item.targetSalePrice],
    ['Seiko SBTR021 Crono', 'relogio', 'Couro preto', 'disponivel', 841.23, 2500]);
  assert.deepStrictEqual(detail.costs.map((c) => [c.category, c.amount]).sort(), [['importacao', 149.84], ['servico', 87.5], ['transporte', 47.95]]);
  assert.strictEqual(detail.item.totalCost, 1126.52);
  assert.deepStrictEqual([detail.purchase?.id, detail.purchase?.number], [id, purchase.number]);
  for (const item of purchase.items) {
    for (const stock of item.stockItems) assert.strictEqual((await getItemDetail(ana.client, stock.id))!.item.totalCost, lineCost(item, purchase.exchangeRate).total, 'tela e banco fazem a mesma conta');
  }
  const after = (await getDashboard(ana.client))!;
  assert.strictEqual(Math.round((after.emMercadoria - before.emMercadoria) * 100), Math.round(purchaseTotals(purchase.items, purchase.exchangeRate).cost * 100));
});

test('depois da entrada o pedido trava; pedido cancelado não edita nem entra, mas pode reabrir', async () => {
  assert.ok(!(await setPurchaseStatus(ana.client, id, 'pedido')).ok);
  assert.ok(!(await savePurchase(ana.client, order([line()]), id)).ok);
  const other = (await listPurchases(ana.client))[0].id;
  assert.ok((await setPurchaseStatus(ana.client, other, 'cancelada')).ok);
  assert.ok(!(await savePurchase(ana.client, order([line()]), other)).ok);
  assert.ok(!(await stockPurchase(ana.client, other)).ok);
  assert.ok((await setPurchaseStatus(ana.client, other, 'pedido')).ok);
  assert.strictEqual((await getPurchase(ana.client, other))!.receivedOn, null);
});

test('tipos: cadastrar, não repetir nome, desativar; pedido em dólar e em real com o tipo novo entra no estoque', async () => {
  assert.ok((await saveItemType(ana.client, { name: '  Pulseira   de teste ', fields: [] })).ok);
  const type = (await listItemTypes(bia.client)).find((t) => t.name === 'Pulseira de teste')!;
  assert.ok(type.active);
  const repeated = await saveItemType(bia.client, { name: 'pulseira DE teste', fields: [] });
  assert.ok(!repeated.ok && /Já existe/.test(repeated.error));
  assert.ok((await saveItemType(bia.client, { name: 'Pulseira teste', fields: ['serie'] }, type.code)).ok);
  assert.ok(!(await saveItemType(bia.client, { name: 'Outro teste', fields: ['x' as 'serie'] })).ok);

  const goods = line({ itemType: type.code, brand: null, model: 'Pulseira de couro', color: null, unitValue: 10.15, servicePercent: 15, serviceValue: 0, freightValue: 3.5, importTax: 20, declaredValue: null });
  for (const [originCountry, currency, exchangeRate, costs] of [['Estados Unidos', 'USD', 5.43210987, ['importacao', 'servico', 'transporte']], ['Brasil', 'BRL', 1, ['outros', 'servico', 'transporte']]] as const) {
    const saved = await savePurchase(ana.client, { ...order([goods]), originCountry, currency, exchangeRate });
    assert.ok(saved.ok, !saved.ok ? saved.error : '');
    assert.ok((await setItemTypeActive(ana.client, type.code, false)).ok, 'desativar não atrapalha pedido aberto');
    assert.ok((await setPurchaseStatus(ana.client, saved.purchaseId, 'concluida')).ok);
    assert.ok((await stockPurchase(ana.client, saved.purchaseId)).ok);
    const purchase = (await getPurchase(ana.client, saved.purchaseId))!;
    assert.deepStrictEqual([purchase.originCountry, purchase.currency, purchase.exchangeRate, purchase.items[0].typeName], [originCountry, currency, exchangeRate, 'Pulseira teste']);
    const detail = (await getItemDetail(ana.client, purchase.items[0].stockItems[0].id))!;
    assert.deepStrictEqual([detail.item.name, detail.item.category], ['Pulseira de couro', type.code]);
    assert.deepStrictEqual(detail.costs.map((c) => c.category).sort(), costs);
    assert.strictEqual(detail.item.totalCost, lineCost(purchase.items[0], exchangeRate).total);
  }
  assert.ok((await ana.client.from('item_types').delete().eq('code', type.code)).error, 'tipo não se apaga');
  assert.ok((await ana.client.from('item_types').insert({ code: 'forjado', name: 'Forjado' })).error, 'código é do banco');
});

test('banco recusa dados ruins mesmo sem passar pela tela, sem deixar pedido pela metade', async () => {
  const before = (await listPurchases(ana.client)).length;
  const good = { item_type: 'relogio', brand: 'Seiko', model: 'X', unit_value: 100 };
  const base = { ordered_on: '2026-11-30', origin_country: 'Japão', currency: 'JPY', exchange_rate: 0.035 };
  for (const payload of [
    { ...base, items: [] }, { ...base }, { ...base, exchange_rate: 0, items: [good] }, { ...base, expected_on: '2026-01-28', items: [good] },
    { ...base, currency: 'iene', items: [good] }, { ...base, currency: 'BRL', items: [good] }, { ...base, origin_country: ' ', items: [good] },
    { ...base, items: [{ ...good, item_type: 'inventado' }] }, { ...base, items: [{ ...good, item_type: null }] },
    { ...base, items: [good, { ...good, model: ' ' }] }, { ...base, items: [{ ...good, unit_value: -1 }] }, { ...base, items: [{ ...good, quantity: 0 }] },
    { ...base, items: [{ ...good, payers: [{ name: 'A', percent: 60 }] }] }, { ...base, items: [{ ...good, payers: [{ name: '', percent: 100 }] }] },
    { ...base, items: [{ ...good, payers: [{ name: 'A', percent: 150 }, { name: 'B', percent: -50 }] }] }, { ...base, items: [{ ...good, payers: { a: 1 } }] },
  ]) assert.ok((await ana.client.rpc('save_purchase', { p_payload: payload })).error, JSON.stringify(payload));
  assert.ok((await ana.client.rpc('set_purchase_status', { p_purchase_id: id, p_status: 'inventado' })).error);
  assert.strictEqual((await listPurchases(ana.client)).length, before);
});

test('visitante e usuário inativo não leem nem gravam; ninguém escreve direto nas tabelas', async () => {
  const calls = [['save_purchase', { p_payload: {} }], ['set_purchase_status', { p_purchase_id: id, p_status: 'pedido' }], ['stock_purchase', { p_purchase_id: id }]] as const;
  for (const client of [anonClient(), inactive.client]) {
    for (const [fn, args] of calls) assert.strictEqual((await client.rpc(fn, args)).error?.code, '42501', fn);
    for (const table of ['purchases', 'purchase_items', 'item_types']) assert.deepStrictEqual((await client.from(table).select('id')).data ?? [], [], table);
  }
  assert.ok(!(await saveItemType(inactive.client, { name: 'Invasor', fields: [] })).ok);
  assert.ok(!(await setItemTypeActive(inactive.client, 'relogio', false)).ok);
  assert.strictEqual((await ana.client.from('purchases').update({ status: 'pedido' }).eq('id', id)).error?.code, '42501');
  assert.strictEqual((await ana.client.from('purchase_items').delete().eq('purchase_id', id)).error?.code, '42501');
});

run('E2E: COMPRAS E ENTRADA NO ESTOQUE');
