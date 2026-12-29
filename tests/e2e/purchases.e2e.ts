// tests/e2e/purchases.e2e.ts
// Compras contra o Supabase real: pedido com várias mercadorias, tipos, moedas, status, entrada única no estoque e permissões.

import assert from 'assert';
import { anonClient, createTestUser, run, seedCustomer, sql, test, TestUser } from './helpers';
import { getPurchase, lineCost, listPurchases, purchaseTotals, savePurchase, setPurchaseStatus, stockPurchase, type PurchaseInput, type PurchaseLine } from '../../src/lib/domain/purchases';
import { listPurchaseStatuses, savePurchaseStatus, setPurchaseStatusActive } from '../../src/lib/domain/purchase-statuses';
import { listSuppliers, saveSupplier, setSupplierActive, supplierName } from '../../src/lib/domain/suppliers';
import { listItemTypes, saveItemType, setItemTypeActive } from '../../src/lib/domain/item-types';
import { addItemCost, createItem, type ItemInput } from '../../src/lib/domain/items';
import { getDashboard, getItemDetail, listPurchaseProducts } from '../../src/lib/domain/app-data';
import { buildManualSaleCommand } from '../../src/lib/domain/manual-deal-commands';
import { executeDealCommand } from '../../src/lib/domain/command-executor';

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
  assert.ok(!early.ok && /recebido/.test(early.error));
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
  assert.deepStrictEqual(detail.costs.map((c) => [c.category, c.amount]).sort(), [['Frete', 47.95], ['Importação', 149.84], ['Serviço', 87.5]]);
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
  assert.ok((await saveItemType(ana.client, { name: '  Pulseira   de teste ', fields: [], costTypes: [' Banho  de ouro ', 'banho de OURO', '', 'Couro'] })).ok);
  const type = (await listItemTypes(bia.client)).find((t) => t.name === 'Pulseira de teste')!;
  assert.ok(type.active);
  assert.deepStrictEqual(type.costTypes, ['Banho de ouro', 'Couro']);
  const repeated = await saveItemType(bia.client, { name: 'pulseira DE teste', fields: [], costTypes: [] });
  assert.ok(!repeated.ok && /Já existe/.test(repeated.error));
  assert.ok((await saveItemType(bia.client, { name: 'Pulseira teste', fields: [{ key: '', label: 'Largura', kind: 'texto' }], costTypes: ['Costura'] }, type.code)).ok);
  assert.ok(!(await saveItemType(bia.client, { name: 'Outro teste', fields: [{ key: '', label: 'X', kind: 'foto' as 'texto' }], costTypes: [] })).ok);
  const field = { key: 'x', label: 'X', kind: 'texto' };
  assert.ifError((await bia.client.from('item_types').update({ fields: [field] }).eq('code', type.code)).error);
  for (const fields of [{}, 'x', null, ['serie'], [field, {}], [{ ...field, key: 'A b' }], [{ ...field, label: ' ' }], [{ ...field, kind: 'foto' }], [{ ...field, kind: 'lista' }], Array(41).fill(field)]) {
    assert.ok((await bia.client.from('item_types').update({ fields }).eq('code', type.code)).error, `banco aceitou ${JSON.stringify(fields).slice(0, 80)}`);
  }

  assert.ok(!(await saveItemType(bia.client, { name: 'Outro teste', fields: [], costTypes: ['x'.repeat(41)] })).ok);
  assert.ifError((await bia.client.from('item_types').update({ cost_types: ['X', 'x'.repeat(40)] }).eq('code', type.code)).error);
  for (const cost_types of [{}, 'x', null, [''], [' Frete'], ['Frete '], [1], [null], ['x'.repeat(41)], Array(61).fill('x')]) {
    assert.ok((await bia.client.from('item_types').update({ cost_types }).eq('code', type.code)).error, `banco aceitou ${JSON.stringify(cost_types).slice(0, 80)}`);
  }
  // Custo: só do tipo da mercadoria; o que já foi lançado sobrevive à mudança do tipo
  assert.ok((await saveItemType(bia.client, { name: 'Pulseira teste', fields: [], costTypes: ['Costura'] }, type.code)).ok);
  const strap = { name: 'Pulseira avulsa', category: type.code, acquisitionCost: 100 };
  assert.ok(!(await createItem(ana.client, ana.id, strap, [{ category: 'Conserto', amount: 10 }])).ok, 'custo de outro tipo');
  const made = await createItem(ana.client, ana.id, strap, [{ category: 'Costura', amount: 10 }]);
  assert.ok(made.ok && made.costsSaved);
  assert.ok((await saveItemType(bia.client, { name: 'Pulseira teste', fields: [], costTypes: ['Fivela'] }, type.code)).ok);
  assert.ok(!(await addItemCost(ana.client, ana.id, made.itemId, { category: 'Costura', amount: 5 })).ok);
  assert.ok((await addItemCost(ana.client, ana.id, made.itemId, { category: 'Fivela', description: 'Aço', amount: 5 })).ok);
  assert.deepStrictEqual((await getItemDetail(ana.client, made.itemId))!.costs.map((c) => [c.category, c.description, c.amount]), [['Costura', 'Costura', 10], ['Fivela', 'Aço', 5]]);
  assert.ok((await ana.client.from('item_costs').update({ category: ' ' }).eq('item_id', made.itemId)).error, 'custo sempre tem nome');

  const goods = line({ itemType: type.code, brand: null, model: 'Pulseira de couro', color: null, unitValue: 10.15, servicePercent: 15, serviceValue: 0, freightValue: 3.5, importTax: 20, declaredValue: null });
  for (const [originCountry, currency, exchangeRate, costs] of [['Estados Unidos', 'USD', 5.43210987, ['Frete', 'Importação', 'Serviço']], ['Brasil', 'BRL', 1, ['Frete', 'Outro', 'Serviço']]] as const) {
    const saved = await savePurchase(ana.client, { ...order([goods]), originCountry, currency, exchangeRate });
    assert.ok(saved.ok, !saved.ok ? saved.error : '');
    assert.ok((await setItemTypeActive(ana.client, type.code, false)).ok, 'desativar não atrapalha pedido aberto');
    assert.ok((await setPurchaseStatus(ana.client, saved.purchaseId, 'concluida')).ok);
    assert.ok((await stockPurchase(ana.client, saved.purchaseId)).ok);
    const purchase = (await getPurchase(ana.client, saved.purchaseId))!;
    assert.deepStrictEqual([purchase.originCountry, purchase.currency, purchase.exchangeRate, purchase.items[0].typeName], [originCountry, currency, exchangeRate, 'Pulseira teste']);
    const detail = (await getItemDetail(ana.client, purchase.items[0].stockItems[0].id))!;
    assert.deepStrictEqual([detail.item.name, detail.item.category, detail.item.values], ['Pulseira de couro', type.code, { modelo: 'Pulseira de couro' }]);
    assert.ok((await ana.client.from('items').update({ attributes: [] }).eq('id', detail.item.id)).error, 'valores são sempre um objeto');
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

test('mercadoria cadastrada ou escolhida no pedido é a mesma peça: a entrada põe o custo nela, sem duplicar', async () => {
  const make = async (input: ItemInput, costs: { category: string; amount: number }[] = []) => {
    const res = await createItem(ana.client, ana.id, input, costs);
    assert.ok(res.ok, !res.ok ? res.error : '');
    return res.itemId;
  };
  const count = async () => (await sql<{ n: number }>('SELECT count(*)::int AS n FROM items'))[0].n;
  const item = async (itemId: string) => (await getItemDetail(ana.client, itemId))!;
  const linked = (itemId: string, over: Partial<PurchaseLine> = {}) => line({ itemId, itemType: '', brand: null, model: '', color: null, ...over });
  const refused = async (items: PurchaseLine[], purchaseId?: string) => {
    const res = await savePurchase(ana.client, order(items), purchaseId);
    assert.ok(!res.ok);
    return res.error;
  };

  const fresh = await make({ name: 'Crono novo', category: 'relogio', acquisitionCost: 999, targetSalePrice: 2500, forPurchase: true });
  const old = await make({ name: 'Crono do estoque', acquisitionCost: 300, targetSalePrice: 1800, identifier: 'SN-1' }, [{ category: 'Conserto', amount: 50 }]);
  const dropped = await make({ name: 'Sai do pedido', category: 'relogio', acquisitionCost: 0, forPurchase: true });
  const sold = await make({ name: 'Vendido antes da entrada', category: 'relogio', acquisitionCost: 100 });
  const freshItem = (await item(fresh)).item;
  assert.deepStrictEqual([freshItem.status, freshItem.acquisitionCost, freshItem.costPending], ['em_preparacao', 0, true], 'nasce sem custo e fora da venda');

  const total = await count();
  const items = [linked(fresh, { targetSalePrice: 2600 }), linked(old, { quantity: 3, targetSalePrice: null }), linked(dropped), linked(sold)];
  assert.match(await refused([linked(fresh), linked(fresh)]), /Mercadoria|mercadoria/);
  const res = await savePurchase(ana.client, order(items));
  assert.ok(res.ok, !res.ok ? res.error : '');
  const saved = (await getPurchase(bia.client, res.purchaseId))!;
  assert.deepStrictEqual(saved.items.map((i) => [i.itemId, i.itemName]), [[fresh, 'Crono novo'], [old, 'Crono do estoque'], [dropped, 'Sai do pedido'], [sold, 'Vendido antes da entrada']]);
  assert.deepStrictEqual([(await item(old)).item.acquisitionCost, (await item(old)).purchase?.date], [300, null], 'nada muda até a entrada');

  // Uma mercadoria fica em um pedido só, também com dois salvando ao mesmo tempo
  await refused([linked(old)]);
  assert.ok(!(await listPurchaseProducts(ana.client)).some((p) => [fresh, old, dropped, sold].includes(p.id)));
  assert.ok((await listPurchaseProducts(ana.client, saved.id)).some((p) => p.id === old));
  const race = await make({ name: 'Disputada', acquisitionCost: 10 });
  assert.deepStrictEqual((await Promise.all([savePurchase(ana.client, order([linked(race)])), savePurchase(bia.client, order([linked(race)]))])).map((r) => r.ok).sort(), [false, true]);

  // Editar mantém os vínculos, solta quem saiu, e um erro não desfaz nada
  await refused([linked(fresh), line({ model: ' ' })], saved.id);
  assert.strictEqual((await getPurchase(ana.client, saved.id))!.items[0].itemId, fresh);
  const kept = saved.items.filter((i) => i.itemId !== dropped);
  assert.ok((await savePurchase(bia.client, { ...saved, items: kept }, saved.id)).ok);
  assert.strictEqual((await item(dropped)).purchase, null);
  assert.ok((await listPurchaseProducts(ana.client)).some((p) => p.id === dropped), 'volta a poder ser escolhida');

  const sale = buildManualSaleCommand({ customerId: await seedCustomer(ana, 'Cliente do pedido'), itemId: sold, totalValue: 2000, paymentMethod: 'pix', cashInflow: 2000 });
  assert.ok(sale.ok);
  assert.ok((await executeDealCommand(sale.command, { supabase: ana.client, userId: ana.id, source: 'MANUAL_WEB' })).success);
  await refused([linked(sold)]);
  assert.ok((await savePurchase(ana.client, { ...saved, items: kept }, saved.id)).ok, 'vendida continua no pedido em que já estava');
  assert.strictEqual(await count(), total + 1, 'salvar o pedido não cria mercadoria');

  assert.ok((await setPurchaseStatus(ana.client, saved.id, 'concluida')).ok);
  assert.deepStrictEqual((await Promise.all([stockPurchase(ana.client, saved.id), stockPurchase(bia.client, saved.id)])).map((r) => r.ok).sort(), [false, true]);
  assert.strictEqual(await count(), total + 3, 'só as outras 2 unidades nascem na entrada');
  const [a, b, c] = [await item(fresh), await item(old), await item(sold)];
  assert.deepStrictEqual([a.item.status, a.item.acquisitionCost, a.item.costPending, a.item.targetSalePrice, a.item.totalCost], ['disponivel', 841.23, false, 2600, 1126.52]);
  assert.deepStrictEqual([b.item.status, b.item.acquisitionCost, b.item.targetSalePrice, b.item.totalCost], ['disponivel', 841.23, 1800, 1176.52], 'troca o valor de compra, mantém o conserto e soma as taxas');
  assert.ok(b.purchase?.date);
  assert.deepStrictEqual([c.item.status, c.item.totalCost], ['vendido', 1126.52]);
  const [deal] = await sql<{ profit: string }>('SELECT d.recognized_profit AS profit FROM deals d JOIN deal_items i ON i.deal_id = d.id WHERE i.item_id = $1', [sold]);
  assert.strictEqual(Number(deal.profit), 873.48, 'lucro da venda refeito com o custo do pedido');
  const units = (await getPurchase(ana.client, saved.id))!.items[1].stockItems.map((s) => s.id);
  assert.strictEqual(units.length, 3);
  for (const unit of units.filter((u) => u !== old)) {
    const twin = (await item(unit)).item;
    assert.deepStrictEqual([twin.name, twin.identifier ?? null, twin.targetSalePrice, twin.totalCost], ['Crono do estoque', null, 1800, 1126.52]);
  }
});

test('status do pedido: criar com cor e efeito, usar no pedido, desativar; o banco protege o que está em uso', async () => {
  const statuses = () => listPurchaseStatuses(bia.client);
  assert.deepStrictEqual((await statuses()).map((s) => s.code), ['pedido', 'enviado', 'alfandega', 'concluida', 'cancelada']);
  const create = async (name: string, stage: 'aberto' | 'recebido' | 'cancelado', color = '#a855f7') => {
    const res = await savePurchaseStatus(ana.client, { name, color, stage });
    assert.ok(res.ok, !res.ok ? res.error : '');
    return res.code;
  };
  const waiting = await create('  Aguardando   pagamento teste ', 'aberto');
  const arrived = await create('Chegou teste', 'recebido', '#22c55e');
  const refunded = await create('Devolvido teste', 'cancelado');
  const repeated = await savePurchaseStatus(bia.client, { name: 'aguardando PAGAMENTO teste', color: '#a855f7', stage: 'aberto' });
  assert.ok(!repeated.ok && /Já existe/.test(repeated.error));
  for (const bad of [{ name: ' ', color: '#a855f7', stage: 'aberto' }, { name: 'X teste', color: 'red', stage: 'aberto' }, { name: 'X teste', color: '#a855f7', stage: 'x' }]) {
    assert.ok(!(await savePurchaseStatus(ana.client, bad as never)).ok);
    assert.ok((await ana.client.from('purchase_statuses').insert(bad)).error, `banco aceitou ${JSON.stringify(bad)}`);
  }

  const product = await createItem(ana.client, ana.id, { name: 'Peça do pedido', acquisitionCost: 0, forPurchase: true });
  assert.ok(product.ok);
  const goods = line({ itemId: product.itemId });
  const made = await savePurchase(ana.client, order([goods]));
  assert.ok(made.ok);
  const read = async () => (await getPurchase(bia.client, made.purchaseId))!;
  assert.strictEqual((await read()).status, 'pedido');
  assert.ok((await setPurchaseStatus(bia.client, made.purchaseId, waiting)).ok);
  assert.deepStrictEqual([(await read()).statusName, (await read()).statusColor, (await read()).stage, (await read()).receivedOn], ['Aguardando pagamento teste', '#a855f7', 'aberto', null]);
  assert.ok(!(await stockPurchase(ana.client, made.purchaseId)).ok, 'em andamento não entra no estoque');

  // Renomear e trocar a cor vale para os pedidos que já usam; o efeito, não
  assert.ok((await savePurchaseStatus(bia.client, { name: 'Pagamento teste', color: '#facc15', stage: 'aberto' }, waiting)).ok);
  assert.deepStrictEqual([(await read()).statusName, (await read()).statusColor], ['Pagamento teste', '#facc15']);
  const changed = await savePurchaseStatus(bia.client, { name: 'Pagamento teste', color: '#facc15', stage: 'recebido' }, waiting);
  assert.ok(!changed.ok && /Há pedidos/.test(changed.error));

  // Desativado sai das escolhas, mas o pedido que o tem continua editável
  assert.ok((await setPurchaseStatusActive(ana.client, waiting, false)).ok);
  assert.ok((await savePurchase(ana.client, order([goods]), made.purchaseId)).ok);
  assert.ok((await setPurchaseStatus(ana.client, made.purchaseId, refunded)).ok);
  const off = await setPurchaseStatus(ana.client, made.purchaseId, waiting);
  assert.ok(!off.ok && /desativado/.test(off.error));

  // Cancelado com qualquer nome trava o pedido e solta a mercadoria para outro
  assert.ok(!(await savePurchase(ana.client, order([goods]), made.purchaseId)).ok);
  assert.ok((await listPurchaseProducts(ana.client)).some((p) => p.id === product.itemId));
  const next = await savePurchase(ana.client, order([goods]));
  assert.ok(next.ok, !next.ok ? next.error : '');
  assert.strictEqual((await getItemDetail(ana.client, product.itemId))!.purchase?.id, next.purchaseId);
  assert.ok(!(await savePurchase(ana.client, order([goods]))).ok, 'mas não para dois');

  // Recebido com qualquer nome libera a entrada, e trocar entre dois recebidos mantém a data
  assert.ok((await setPurchaseStatus(ana.client, next.purchaseId, 'concluida')).ok);
  await sql("UPDATE purchases SET received_on = '2026-12-01' WHERE id = $1", [next.purchaseId]);
  assert.ok((await setPurchaseStatus(ana.client, next.purchaseId, arrived)).ok);
  assert.strictEqual((await getPurchase(ana.client, next.purchaseId))!.receivedOn, '2026-12-01');
  assert.ok((await stockPurchase(ana.client, next.purchaseId)).ok);
  assert.strictEqual((await getItemDetail(ana.client, product.itemId))!.item.status, 'disponivel');

  // Sempre resta um de cada efeito, também com dois desativando ao mesmo tempo; pedido novo começa no primeiro ativo
  const race = await Promise.all([setPurchaseStatusActive(ana.client, 'concluida', false), setPurchaseStatusActive(bia.client, arrived, false)]);
  assert.deepStrictEqual(race.map((r) => r.ok).sort(), [false, true]);
  assert.ok(race.some((r) => !r.ok && /único status/.test(r.error)));
  assert.ok((await setPurchaseStatusActive(ana.client, 'concluida', true)).ok);
  assert.ok((await setPurchaseStatusActive(ana.client, 'pedido', false)).ok);
  const third = await savePurchase(ana.client, order([line()]));
  assert.ok(third.ok);
  assert.strictEqual((await getPurchase(ana.client, third.purchaseId))!.status, 'enviado');
  assert.ok((await setPurchaseStatusActive(ana.client, 'pedido', true)).ok);

  assert.ok((await ana.client.from('purchase_statuses').delete().eq('code', refunded)).error, 'status não se apaga');
  assert.ok((await ana.client.from('purchase_statuses').insert({ code: 'forjado', name: 'Forjado teste', color: '#ffffff' })).error, 'código é do banco');
  assert.ok(!(await savePurchaseStatus(inactive.client, { name: 'Invasor teste', color: '#ffffff', stage: 'aberto' })).ok);
  assert.ok(!(await setPurchaseStatusActive(inactive.client, 'enviado', false)).ok);
});

test('fornecedor: nada é obrigatório, o que vem preenchido é conferido, e o pedido acompanha o cadastro', async () => {
  assert.deepStrictEqual((await listSuppliers(bia.client)).map(supplierName), ['RukaEnvia']);
  const create = async (input: Parameters<typeof saveSupplier>[1]) => {
    const res = await saveSupplier(ana.client, input);
    assert.ok(res.ok, !res.ok ? res.error : '');
    return res.id;
  };
  const read = async (supplierId: string) => (await listSuppliers(bia.client)).find((s) => s.id === supplierId)!;
  assert.strictEqual(supplierName(await read(await create({}))), 'Fornecedor sem título', 'cadastro vazio é aceito');
  const full = await create({
    title: '  Loja   completa teste ', legal_name: 'Loja Completa LTDA', document: '11222333000181', state_registration: '123', contact_name: 'Ana', email: 'loja@exemplo.com', phone: '(83) 99999-9999',
    website: 'exemplo.com', postal_code: '58000000', street: 'Rua A', street_number: '10', complement: 'Sala 2', district: 'Centro', city: 'João Pessoa', state: 'PB', notes: 'Paga adiantado',
  });
  const saved = await read(full);
  assert.deepStrictEqual([saved.title, saved.document, saved.postal_code, saved.country, saved.city, saved.website, saved.notes], ['Loja completa teste', '11.222.333/0001-81', '58000-000', 'BR', 'João Pessoa', 'exemplo.com', 'Paga adiantado']);
  assert.strictEqual((await read(await create({ title: 'Pessoa teste', document: '52998224725' }))).document, '529.982.247-25');
  assert.strictEqual((await read(await create({ title: 'Japonês teste', country: 'JP', document: 'T1234', postal_code: '100-0001', state: 'Tóquio' }))).postal_code, '100-0001');
  for (const [input, message] of [
    [{ document: '11222333000180' }, /CNPJ inválido/], [{ document: '52998224724' }, /CPF inválido/], [{ document: '123' }, /incompleto/], [{ postal_code: '58' }, /CEP/],
    [{ email: 'x' }, /E-mail/], [{ phone: '123' }, /Telefone/], [{ title: 'LOJA completa TESTE' }, /Já existe/],
  ] as const) {
    const res = await saveSupplier(ana.client, input);
    assert.ok(!res.ok && message.test(res.error), JSON.stringify(input));
  }

  const made = await savePurchase(ana.client, { ...order([line()]), supplierId: full, origin: 'ignorado' });
  assert.ok(made.ok, !made.ok ? made.error : '');
  const purchase = async () => (await getPurchase(bia.client, made.purchaseId))!;
  assert.deepStrictEqual([(await purchase()).supplierId, (await purchase()).origin], [full, 'Loja completa teste']);
  assert.ok((await saveSupplier(bia.client, { ...saved, title: 'Loja renomeada teste' }, full)).ok);
  assert.strictEqual((await purchase()).origin, 'Loja renomeada teste');
  assert.ok((await setSupplierActive(bia.client, full, false)).ok);
  assert.ok((await savePurchase(ana.client, await purchase(), made.purchaseId)).ok, 'desativado continua no pedido');
  assert.strictEqual((await purchase()).supplierId, full);
  assert.ok((await savePurchase(ana.client, { ...(await purchase()), supplierId: null, origin: null }, made.purchaseId)).ok);
  assert.deepStrictEqual([(await purchase()).supplierId, (await purchase()).origin], [null, null]);
  assert.ok((await savePurchase(ana.client, { ...(await purchase()), origin: 'Nome digitado' }, made.purchaseId)).ok);
  assert.strictEqual((await purchase()).origin, 'Nome digitado', 'pedido antigo mantém o nome');
  assert.ok(!(await savePurchase(ana.client, { ...order([line()]), supplierId: ana.id })).ok, 'fornecedor inexistente');

  assert.ok((await ana.client.from('suppliers').delete().eq('id', full)).error, 'fornecedor não se apaga');
  assert.ok(!(await saveSupplier(inactive.client, { title: 'Invasor teste' })).ok);
  assert.ok(!(await setSupplierActive(inactive.client, full, true)).ok);
});

test('visitante e usuário inativo não leem nem gravam; ninguém escreve direto nas tabelas', async () => {
  const calls = [['save_purchase', { p_payload: {} }], ['set_purchase_status', { p_purchase_id: id, p_status: 'pedido' }], ['stock_purchase', { p_purchase_id: id }]] as const;
  for (const client of [anonClient(), inactive.client]) {
    for (const [fn, args] of calls) assert.strictEqual((await client.rpc(fn, args)).error?.code, '42501', fn);
    for (const table of ['purchases', 'purchase_items', 'item_types', 'purchase_statuses', 'suppliers']) assert.deepStrictEqual((await client.from(table).select('*')).data ?? [], [], table);
  }
  assert.ok(!(await saveItemType(inactive.client, { name: 'Invasor', fields: [], costTypes: [] })).ok);
  assert.ok(!(await setItemTypeActive(inactive.client, 'relogio', false)).ok);
  assert.strictEqual((await ana.client.from('purchases').update({ status: 'pedido' }).eq('id', id)).error?.code, '42501');
  assert.strictEqual((await ana.client.from('purchase_items').delete().eq('purchase_id', id)).error?.code, '42501');
});

run('E2E: COMPRAS E ENTRADA NO ESTOQUE');
