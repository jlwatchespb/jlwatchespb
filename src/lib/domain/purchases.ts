// Compras: pedidos de qualquer país, moeda e tipo de mercadoria. Custos na moeda do pedido, POR UNIDADE; o frete entra uma vez só.
// As contas daqui repetem as da RPC stock_purchase (centavos), para a tela mostrar o que vai para o estoque.

import type { SupabaseClient } from '@supabase/supabase-js';
import { findCurrency } from '@/lib/currencies';
import { toCents, toReais } from '@/lib/finance/money';
import type { PurchaseStage } from '@/lib/domain/purchase-statuses';
import { supplierName, type SupplierData } from '@/lib/domain/suppliers';

export interface Payer {
  name: string;
  percent: number;
}

export interface PurchaseLine {
  /** Mercadoria cadastrada que está neste pedido. Sem ela (pedidos antigos), a mercadoria nasce na entrada com os dados da linha. */
  itemId?: string | null;
  itemName?: string | null;
  /** Código do tipo cadastrado em Configurações. */
  itemType: string;
  brand: string | null;
  /** Modelo ou descrição do produto. */
  model: string;
  color: string | null;
  quantity: number;
  /** Valor declarado pelo enviador: informativo, não entra no custo. */
  declaredValue: number | null;
  unitValue: number;
  /** Preenchido quando a taxa de serviço foi informada em %. */
  servicePercent: number | null;
  serviceValue: number;
  freightValue: number;
  /** Imposto pago no Brasil, em reais. */
  importTax: number;
  targetSalePrice: number | null;
  payers: Payer[];
}

export interface PurchaseInput {
  orderedOn: string;
  expectedOn: string | null;
  originCountry: string;
  /** Fornecedor cadastrado em Configurações. */
  supplierId?: string | null;
  /** Nome do fornecedor. Só é gravado como veio quando não há `supplierId` (pedido antigo com nome digitado). */
  origin: string | null;
  shippingMethod: string | null;
  /** Código ISO (JPY, USD…). */
  currency: string;
  /** Quanto vale 1 unidade da moeda em reais. */
  exchangeRate: number;
  notes: string | null;
  items: PurchaseLine[];
}

export interface Purchase extends Omit<PurchaseInput, 'items'> {
  id: string;
  number: number;
  /** Código do status cadastrado em Configurações; `stage` é o efeito dele no pedido. */
  status: string;
  statusName: string;
  statusColor: string;
  stage: PurchaseStage;
  receivedOn: string | null;
  stockedAt: string | null;
  items: Array<PurchaseLine & { id: string; typeName: string; stockItems: Array<{ id: string; name: string }> }>;
}

// ------------------------------------------------------------------ contas

export const purchaseItemName = (i: Pick<PurchaseLine, 'itemName' | 'brand' | 'model'>) => i.itemName || [i.brand, i.model].filter(Boolean).join(' ');

/** Valor × cotação em centavos de real, com o mesmo arredondamento do banco (metade para cima). */
export function convertToCents(value: number, exchangeRate: number): number {
  const product = BigInt(Math.round(value * 100)) * BigInt(Math.round(exchangeRate * 100_000_000));
  return Number((product + BigInt(50_000_000)) / BigInt(100_000_000));
}

/** Taxa de serviço a partir do percentual; moedas como o iene não têm centavos. */
export function serviceFromPercent(unitValue: number, percent: number, currency: string): number {
  const step = findCurrency(currency)?.whole ? 1 : 100;
  return Math.round((unitValue * step * Math.round(percent * 100)) / 10_000) / step;
}

export interface LineCost {
  goods: number;
  service: number;
  freight: number;
  importTax: number;
  withoutTax: number;
  total: number;
  profit: number | null;
}

/** Custo de UMA unidade, em reais. */
export function lineCost(line: Pick<PurchaseLine, 'unitValue' | 'serviceValue' | 'freightValue' | 'importTax' | 'targetSalePrice'>, exchangeRate: number): LineCost {
  const goods = convertToCents(line.unitValue, exchangeRate);
  const service = convertToCents(line.serviceValue, exchangeRate);
  const freight = convertToCents(line.freightValue, exchangeRate);
  const tax = toCents(line.importTax);
  const withoutTax = goods + service + freight;
  const total = withoutTax + tax;
  return {
    goods: toReais(goods), service: toReais(service), freight: toReais(freight), importTax: toReais(tax),
    withoutTax: toReais(withoutTax), total: toReais(total),
    profit: line.targetSalePrice === null ? null : toReais(toCents(line.targetSalePrice) - total),
  };
}

/** Reparte um valor pelas porcentagens; o último leva o que faltar de centavos. */
export function splitByPayers(amount: number, payers: Payer[]): Array<Payer & { amount: number }> {
  const cents = toCents(amount);
  let left = cents;
  return payers.map((p, i) => {
    const share = i === payers.length - 1 ? left : Math.round((cents * p.percent) / 100);
    left -= share;
    return { ...p, amount: toReais(share) };
  });
}

export interface PurchaseTotals {
  units: number;
  cost: number;
  sale: number;
  /** Lucro previsto só das mercadorias com preço de venda. */
  profit: number;
  unpriced: number;
  payers: Array<{ name: string; amount: number }>;
}

export function purchaseTotals(items: PurchaseLine[], exchangeRate: number): PurchaseTotals {
  const totals = { units: 0, cost: 0, sale: 0, profit: 0, unpriced: 0 };
  const payers = new Map<string, { name: string; cents: number }>();
  for (const line of items) {
    const unit = lineCost(line, exchangeRate);
    totals.units += line.quantity;
    totals.cost += toCents(unit.total) * line.quantity;
    if (unit.profit === null) totals.unpriced += line.quantity;
    else {
      totals.sale += toCents(line.targetSalePrice ?? 0) * line.quantity;
      totals.profit += toCents(unit.profit) * line.quantity;
    }
    for (const share of splitByPayers(toReais(toCents(unit.total) * line.quantity), line.payers)) {
      const key = share.name.trim().toLocaleLowerCase('pt-BR');
      const entry = payers.get(key) ?? { name: share.name.trim(), cents: 0 };
      entry.cents += toCents(share.amount);
      payers.set(key, entry);
    }
  }
  return {
    units: totals.units, unpriced: totals.unpriced,
    cost: toReais(totals.cost), sale: toReais(totals.sale), profit: toReais(totals.profit),
    payers: [...payers.values()].map((p) => ({ name: p.name, amount: toReais(p.cents) })),
  };
}

// ------------------------------------------------------------------ validação

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX = 9_999_999_999;
const isAmount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX;

/** Primeira pendência do pedido, em português; null quando está tudo certo. */
export function purchaseError(input: PurchaseInput): string | null {
  if (!ISO_DATE.test(input.orderedOn ?? '')) return 'Informe a data do pedido.';
  if (input.expectedOn && !ISO_DATE.test(input.expectedOn)) return 'Previsão de entrega inválida.';
  if (input.expectedOn && input.expectedOn < input.orderedOn) return 'A previsão de entrega não pode ser antes da data do pedido.';
  if (!input.originCountry?.trim()) return 'Informe o país de origem.';
  if (input.originCountry.trim().length > 60) return 'O nome do país vai até 60 letras.';
  const currency = findCurrency(input.currency);
  if (!currency) return 'Escolha a moeda da compra.';
  if (!Number.isFinite(input.exchangeRate) || input.exchangeRate <= 0 || input.exchangeRate >= 1000) return `Informe a cotação: quanto vale 1 ${currency.name} em reais.`;
  if (currency.weak && input.exchangeRate >= 1) return `Confira a cotação: use o valor de 1 ${currency.name} em reais (ex.: 0,035).`;
  if (currency.code === 'BRL' && input.exchangeRate !== 1) return 'Compra em real não usa cotação.';
  if (!Array.isArray(input.items) || input.items.length === 0) return 'Adicione pelo menos uma mercadoria.';
  if (input.items.length > 100) return 'Um pedido aceita até 100 mercadorias diferentes.';
  for (const [i, line] of input.items.entries()) {
    const which = `Mercadoria ${i + 1}`;
    if (!line.itemId && !line.itemType) return `${which}: escolha o tipo.`;
    if (!line.itemId && !line.model?.trim()) return `${which}: informe o modelo ou a descrição.`;
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 100) return `${which}: a quantidade vai de 1 a 100.`;
    if (!isAmount(line.unitValue) || line.unitValue === 0) return `${which}: informe o valor da mercadoria.`;
    if (!isAmount(line.serviceValue) || !isAmount(line.freightValue) || !isAmount(line.importTax)) return `${which}: confira taxa de serviço, frete e importação.`;
    if (line.servicePercent !== null && !(line.servicePercent >= 0 && line.servicePercent <= 100)) return `${which}: a taxa de serviço vai de 0 a 100%.`;
    if (line.declaredValue !== null && !isAmount(line.declaredValue)) return `${which}: valor declarado inválido.`;
    if (line.targetSalePrice !== null && !isAmount(line.targetSalePrice)) return `${which}: valor de venda inválido.`;
    if (line.payers.length > 10) return `${which}: até 10 pessoas na divisão.`;
    if (line.payers.some((p) => !p.name?.trim() || !(p.percent > 0))) return `${which}: informe nome e porcentagem de quem pagou.`;
    const percent = line.payers.reduce((acc, p) => acc + Math.round(p.percent * 100), 0);
    if (line.payers.length > 0 && percent !== 10_000) return `${which}: quem pagou soma ${(percent / 100).toLocaleString('pt-BR')}%; precisa dar 100%.`;
  }
  return null;
}

// ------------------------------------------------------------------ leitura

const SELECT =
  'id, number, status, ordered_on, expected_on, received_on, origin_country, origin, shipping_method, currency, exchange_rate, notes, stocked_at, purchase_statuses(name, color, stage), supplier_id, suppliers(title, legal_name, document), ' +
  'purchase_items(id, position, item_type, brand, model, color, quantity, declared_value, unit_value, service_percent, service_value, freight_value, import_tax, target_sale_price, payers, item_types(name), items(id, name))';

interface Row {
  id: string; number: number; status: string; purchase_statuses: { name: string; color: string; stage: PurchaseStage }; ordered_on: string; expected_on: string | null; received_on: string | null;
  supplier_id: string | null; suppliers: Pick<SupplierData, 'title' | 'legal_name' | 'document'> | null;
  origin_country: string; origin: string | null; shipping_method: string | null; currency: string; exchange_rate: number; notes: string | null; stocked_at: string | null;
  purchase_items: Array<{
    id: string; position: number; item_type: string | null; brand: string | null; model: string; color: string | null; quantity: number; declared_value: number | null; unit_value: number;
    service_percent: number | null; service_value: number; freight_value: number; import_tax: number; target_sale_price: number | null; payers: Payer[];
    item_types: { name: string } | null; items: Array<{ id: string; name: string }>;
  }>;
}

const orNull = (v: number | null) => (v === null ? null : Number(v));

function toPurchase(row: Row): Purchase {
  return {
    id: row.id, number: row.number, status: row.status, statusName: row.purchase_statuses.name, statusColor: row.purchase_statuses.color, stage: row.purchase_statuses.stage, orderedOn: row.ordered_on, expectedOn: row.expected_on, receivedOn: row.received_on,
    originCountry: row.origin_country, supplierId: row.supplier_id, origin: row.suppliers ? supplierName(row.suppliers) : row.origin, shippingMethod: row.shipping_method, currency: row.currency, exchangeRate: Number(row.exchange_rate), notes: row.notes, stockedAt: row.stocked_at,
    items: [...row.purchase_items].sort((a, b) => a.position - b.position).map((i) => ({
      id: i.id, itemId: row.stocked_at ? null : i.items?.[0]?.id ?? null, itemName: i.items?.[0]?.name ?? null,
      itemType: i.item_type ?? '', typeName: i.item_types?.name ?? i.item_type ?? '', brand: i.brand, model: i.model, color: i.color, quantity: i.quantity,
      declaredValue: orNull(i.declared_value), unitValue: Number(i.unit_value), servicePercent: orNull(i.service_percent), serviceValue: Number(i.service_value),
      freightValue: Number(i.freight_value), importTax: Number(i.import_tax), targetSalePrice: orNull(i.target_sale_price),
      payers: i.payers.map((p) => ({ name: p.name, percent: Number(p.percent) })), stockItems: i.items ?? [],
    })),
  };
}

export async function listPurchases(supabase: SupabaseClient, limit = 200): Promise<Purchase[]> {
  const { data, error } = await supabase.from('purchases').select(SELECT).order('number', { ascending: false }).limit(limit);
  if (error) throw new Error(`Falha ao consultar compras: ${error.message}`);
  return ((data ?? []) as unknown as Row[]).map(toPurchase);
}

export async function getPurchase(supabase: SupabaseClient, id: string): Promise<Purchase | null> {
  const { data } = await supabase.from('purchases').select(SELECT).eq('id', id).maybeSingle();
  return data ? toPurchase(data as unknown as Row) : null;
}

/** Pedido que ainda aceita alteração (nem no estoque, nem cancelado). */
export const isPurchaseEditable = (p: Pick<Purchase, 'stockedAt' | 'stage'>) => !p.stockedAt && p.stage !== 'cancelado';

// ------------------------------------------------------------------ escrita (RPCs atômicas)

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type RpcError = { message: string; hint?: string | null; code?: string };

function rpcMessage(error: RpcError, fallback: string): string {
  if (error.hint === 'PURCHASE_LOCKED') return 'Este pedido já foi encerrado. Atualize a tela.';
  if (error.hint === 'ITEM_UNAVAILABLE') return 'Uma das mercadorias já está em outro pedido ou foi vendida. Tire essa mercadoria e tente de novo.';
  if (error.hint === 'PURCHASE_NOT_FINISHED') return 'Marque o pedido como recebido antes de dar entrada no estoque.';
  if (error.hint === 'STATUS_UNAVAILABLE') return 'Este status foi desativado. Atualize a tela e escolha outro.';
  if (error.code === 'P0002') return 'Pedido não encontrado.';
  return fallback;
}

export async function savePurchase(supabase: SupabaseClient, input: PurchaseInput, id?: string): Promise<Result<{ purchaseId: string }>> {
  const invalid = purchaseError(input);
  if (invalid) return { ok: false, error: invalid };
  const { data, error } = await supabase.rpc('save_purchase', {
    p_payload: {
      id: id ?? null, ordered_on: input.orderedOn, expected_on: input.expectedOn || null, origin_country: input.originCountry.trim(), supplier_id: input.supplierId || null, origin: input.origin, shipping_method: input.shippingMethod,
      currency: input.currency, exchange_rate: input.exchangeRate, notes: input.notes,
      items: input.items.map((l) => ({
        item_id: l.itemId ?? null, item_type: l.itemType || null, brand: l.brand, model: l.model, color: l.color, quantity: l.quantity, declared_value: l.declaredValue, unit_value: l.unitValue,
        service_percent: l.servicePercent,
        service_value: l.servicePercent === null ? l.serviceValue : serviceFromPercent(l.unitValue, l.servicePercent, input.currency),
        freight_value: l.freightValue, import_tax: l.importTax, target_sale_price: l.targetSalePrice,
        payers: l.payers.map((p) => ({ name: p.name.trim(), percent: p.percent })),
      })),
    },
  });
  if (error) return { ok: false, error: rpcMessage(error, 'Não consegui salvar o pedido. Nada foi alterado.') };
  return { ok: true, purchaseId: (data as { purchase_id: string }).purchase_id };
}

export async function setPurchaseStatus(supabase: SupabaseClient, id: string, status: string): Promise<Result> {
  const { error } = await supabase.rpc('set_purchase_status', { p_purchase_id: id, p_status: status });
  return error ? { ok: false, error: rpcMessage(error, 'Não consegui mudar o status. Tente de novo.') } : { ok: true };
}

export async function stockPurchase(supabase: SupabaseClient, id: string): Promise<Result<{ itemIds: string[] }>> {
  const { data, error } = await supabase.rpc('stock_purchase', { p_purchase_id: id });
  if (error) return { ok: false, error: rpcMessage(error, 'Não consegui dar entrada no estoque. Nada foi alterado.') };
  return { ok: true, itemIds: (data as { item_ids: string[] }).item_ids };
}
