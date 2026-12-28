// Compras: pedidos de importação de relógios. Custos em iene POR UNIDADE; o frete entra uma vez só.
// As contas daqui repetem as da RPC stock_purchase (centavos), para a tela mostrar o que vai para o estoque.

import type { SupabaseClient } from '@supabase/supabase-js';
import { toCents, toReais } from '@/lib/finance/money';

export const PURCHASE_STATUSES = [
  { value: 'pedido', label: 'Pedido feito', tone: 'neutral' },
  { value: 'enviado', label: 'Enviado', tone: 'amber' },
  { value: 'alfandega', label: 'Na alfândega', tone: 'amber' },
  { value: 'concluida', label: 'Concluído', tone: 'emerald' },
  { value: 'cancelada', label: 'Cancelado', tone: 'rose' },
] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number]['value'];
export const purchaseStatusView = (status: string) => PURCHASE_STATUSES.find((s) => s.value === status) ?? PURCHASE_STATUSES[0];

export interface Payer {
  name: string;
  percent: number;
}

export interface PurchaseLine {
  brand: string;
  model: string;
  color: string | null;
  quantity: number;
  /** Valor declarado pelo enviador: informativo, não entra no custo. */
  declaredYen: number | null;
  watchYen: number;
  /** Preenchido quando a taxa de serviço foi informada em %. */
  servicePercent: number | null;
  serviceYen: number;
  freightYen: number;
  importTax: number;
  targetSalePrice: number | null;
  payers: Payer[];
}

export interface PurchaseInput {
  orderedOn: string;
  expectedOn: string | null;
  origin: string | null;
  shippingMethod: string | null;
  exchangeRate: number;
  notes: string | null;
  items: PurchaseLine[];
}

export interface Purchase extends Omit<PurchaseInput, 'items'> {
  id: string;
  number: number;
  status: PurchaseStatus;
  receivedOn: string | null;
  stockedAt: string | null;
  items: Array<PurchaseLine & { id: string; stockItems: Array<{ id: string; name: string }> }>;
}

// ------------------------------------------------------------------ contas

/** Iene × cotação em centavos de real, com o mesmo arredondamento do banco (metade para cima). */
export function yenToCents(yen: number, exchangeRate: number): number {
  const product = BigInt(Math.round(yen * 100)) * BigInt(Math.round(exchangeRate * 1_000_000));
  return Number((product + BigInt(500_000)) / BigInt(1_000_000));
}

/** Taxa de serviço em iene a partir do percentual (o iene não tem centavos). */
export function serviceFromPercent(watchYen: number, percent: number): number {
  return Math.round((watchYen * Math.round(percent * 100)) / 10_000);
}

export interface LineCost {
  watch: number;
  service: number;
  freight: number;
  importTax: number;
  withoutTax: number;
  total: number;
  profit: number | null;
}

/** Custo de UMA unidade, em reais. */
export function lineCost(line: Pick<PurchaseLine, 'watchYen' | 'serviceYen' | 'freightYen' | 'importTax' | 'targetSalePrice'>, exchangeRate: number): LineCost {
  const watch = yenToCents(line.watchYen, exchangeRate);
  const service = yenToCents(line.serviceYen, exchangeRate);
  const freight = yenToCents(line.freightYen, exchangeRate);
  const tax = toCents(line.importTax);
  const withoutTax = watch + service + freight;
  const total = withoutTax + tax;
  return {
    watch: toReais(watch), service: toReais(service), freight: toReais(freight), importTax: toReais(tax),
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
  /** Lucro previsto só dos relógios com preço de venda. */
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
  if (!Number.isFinite(input.exchangeRate) || input.exchangeRate <= 0) return 'Informe a cotação do iene.';
  if (input.exchangeRate >= 1) return 'Confira a cotação do iene: use o valor de 1 iene em reais (ex.: 0,035).';
  if (!Array.isArray(input.items) || input.items.length === 0) return 'Adicione pelo menos um relógio.';
  if (input.items.length > 100) return 'Um pedido aceita até 100 relógios diferentes.';
  for (const [i, line] of input.items.entries()) {
    const which = `Relógio ${i + 1}`;
    if (!line.brand?.trim() || !line.model?.trim()) return `${which}: informe marca e modelo.`;
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 100) return `${which}: a quantidade vai de 1 a 100.`;
    if (!isAmount(line.watchYen) || line.watchYen === 0) return `${which}: informe o valor do relógio em iene.`;
    if (!isAmount(line.serviceYen) || !isAmount(line.freightYen) || !isAmount(line.importTax)) return `${which}: confira taxa de serviço, frete e importação.`;
    if (line.servicePercent !== null && !(line.servicePercent >= 0 && line.servicePercent <= 100)) return `${which}: a taxa de serviço vai de 0 a 100%.`;
    if (line.declaredYen !== null && !isAmount(line.declaredYen)) return `${which}: valor declarado inválido.`;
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
  'id, number, status, ordered_on, expected_on, received_on, origin, shipping_method, exchange_rate, notes, stocked_at, ' +
  'purchase_items(id, position, brand, model, color, quantity, declared_yen, watch_yen, service_percent, service_yen, freight_yen, import_tax, target_sale_price, payers, items(id, name))';

interface Row {
  id: string; number: number; status: PurchaseStatus; ordered_on: string; expected_on: string | null; received_on: string | null;
  origin: string | null; shipping_method: string | null; exchange_rate: number; notes: string | null; stocked_at: string | null;
  purchase_items: Array<{
    id: string; position: number; brand: string; model: string; color: string | null; quantity: number; declared_yen: number | null; watch_yen: number;
    service_percent: number | null; service_yen: number; freight_yen: number; import_tax: number; target_sale_price: number | null; payers: Payer[];
    items: Array<{ id: string; name: string }>;
  }>;
}

const orNull = (v: number | null) => (v === null ? null : Number(v));

function toPurchase(row: Row): Purchase {
  return {
    id: row.id, number: row.number, status: row.status, orderedOn: row.ordered_on, expectedOn: row.expected_on, receivedOn: row.received_on,
    origin: row.origin, shippingMethod: row.shipping_method, exchangeRate: Number(row.exchange_rate), notes: row.notes, stockedAt: row.stocked_at,
    items: [...row.purchase_items].sort((a, b) => a.position - b.position).map((i) => ({
      id: i.id, brand: i.brand, model: i.model, color: i.color, quantity: i.quantity,
      declaredYen: orNull(i.declared_yen), watchYen: Number(i.watch_yen), servicePercent: orNull(i.service_percent), serviceYen: Number(i.service_yen),
      freightYen: Number(i.freight_yen), importTax: Number(i.import_tax), targetSalePrice: orNull(i.target_sale_price),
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
export const isPurchaseEditable = (p: Pick<Purchase, 'stockedAt' | 'status'>) => !p.stockedAt && p.status !== 'cancelada';

// ------------------------------------------------------------------ escrita (RPCs atômicas)

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type RpcError = { message: string; hint?: string | null; code?: string };

function rpcMessage(error: RpcError, fallback: string): string {
  if (error.hint === 'PURCHASE_LOCKED') return 'Este pedido já foi encerrado. Atualize a tela.';
  if (error.hint === 'PURCHASE_NOT_FINISHED') return 'Marque o pedido como concluído antes de dar entrada no estoque.';
  if (error.code === 'P0002') return 'Pedido não encontrado.';
  return fallback;
}

export async function savePurchase(supabase: SupabaseClient, input: PurchaseInput, id?: string): Promise<Result<{ purchaseId: string }>> {
  const invalid = purchaseError(input);
  if (invalid) return { ok: false, error: invalid };
  const { data, error } = await supabase.rpc('save_purchase', {
    p_payload: {
      id: id ?? null, ordered_on: input.orderedOn, expected_on: input.expectedOn || null, origin: input.origin, shipping_method: input.shippingMethod,
      exchange_rate: input.exchangeRate, notes: input.notes,
      items: input.items.map((l) => ({
        brand: l.brand, model: l.model, color: l.color, quantity: l.quantity, declared_yen: l.declaredYen, watch_yen: l.watchYen,
        service_percent: l.servicePercent,
        service_yen: l.servicePercent === null ? l.serviceYen : serviceFromPercent(l.watchYen, l.servicePercent),
        freight_yen: l.freightYen, import_tax: l.importTax, target_sale_price: l.targetSalePrice,
        payers: l.payers.map((p) => ({ name: p.name.trim(), percent: p.percent })),
      })),
    },
  });
  if (error) return { ok: false, error: rpcMessage(error, 'Não consegui salvar o pedido. Nada foi alterado.') };
  return { ok: true, purchaseId: (data as { purchase_id: string }).purchase_id };
}

export async function setPurchaseStatus(supabase: SupabaseClient, id: string, status: PurchaseStatus): Promise<Result> {
  if (!PURCHASE_STATUSES.some((s) => s.value === status)) return { ok: false, error: 'Status inválido.' };
  const { error } = await supabase.rpc('set_purchase_status', { p_purchase_id: id, p_status: status });
  return error ? { ok: false, error: rpcMessage(error, 'Não consegui mudar o status. Tente de novo.') } : { ok: true };
}

export async function stockPurchase(supabase: SupabaseClient, id: string): Promise<Result<{ itemIds: string[] }>> {
  const { data, error } = await supabase.rpc('stock_purchase', { p_purchase_id: id });
  if (error) return { ok: false, error: rpcMessage(error, 'Não consegui dar entrada no estoque. Nada foi alterado.') };
  return { ok: true, itemIds: (data as { item_ids: string[] }).item_ids };
}
