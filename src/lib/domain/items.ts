// src/lib/domain/items.ts
// Cadastro/edição de mercadorias e custos agregados. O custo total (CMV) é sempre
// compra + custos agregados (motor de CMV existente); a venda baixa o item pela RPC de negócio.

import type { SupabaseClient } from '@supabase/supabase-js';
import { calculateItemCMVCents } from '@/lib/finance/cmv';
import { toCents, toReais } from '@/lib/finance/money';
import { costTypesOf, fieldsOfType, listItemTypes } from '@/lib/domain/item-types';
import { BASE_FIELDS, columnsFrom, type ItemField } from '@/lib/domain/item-fields';
import { checkPhotos, photoColumns } from '@/lib/domain/item-photos';

export interface ItemCostInput {
  /** Nome do tipo de custo, como está no tipo da mercadoria. */
  category: string;
  description?: string | null;
  amount: number;
}

/** Status que o usuário escolhe na mão; vendido/recebido em troca vêm dos negócios. */
export const EDITABLE_ITEM_STATUSES = [
  { value: 'disponivel', label: 'Disponível' },
  { value: 'reservado', label: 'Reservado' },
] as const;
export type EditableItemStatus = (typeof EDITABLE_ITEM_STATUSES)[number]['value'];

export interface ItemInput {
  /** Título. */
  name: string;
  /** Sem valor, a mercadoria nova entra disponível e a existente fica como está. */
  status?: EditableItemStatus;
  category?: string | null;
  identifier?: string | null;
  /** Campos do tipo, por chave, como foram digitados; o que não vier fica como está. */
  values?: Record<string, string>;
  acquisitionCost: number;
  targetSalePrice?: number | null;
  description?: string | null;
  /** Só no cadastro: mercadoria de um pedido de compra. Entra como “Em pedido”, e o custo vem na entrada no estoque. */
  forPurchase?: boolean;
  /** Só no cadastro: caminhos das imagens, a principal primeiro. Depois elas mudam por changeItemPhotos. */
  photos?: string[];
}

const clean = (v: string | null | undefined, max: number) => {
  const t = (v ?? '').trim();
  return t ? t.slice(0, max) : null;
};

type Attributes = Parameters<typeof columnsFrom>[2];

export function validateItemInput(input: ItemInput, fields: ItemField[] = BASE_FIELDS, before?: Attributes) {
  const name = clean(input.name, 160);
  if (!name) return { ok: false as const, error: 'Informe o título da mercadoria.' };
  if (!(input.acquisitionCost >= 0) || !Number.isFinite(input.acquisitionCost)) {
    return { ok: false as const, error: 'Informe o valor de compra.' };
  }
  if (input.targetSalePrice !== null && input.targetSalePrice !== undefined && !(input.targetSalePrice >= 0)) {
    return { ok: false as const, error: 'Preço de venda inválido.' };
  }
  if (input.status && !EDITABLE_ITEM_STATUSES.some((s) => s.value === input.status)) return { ok: false as const, error: 'Status inválido.' };
  const typed = columnsFrom(fields, input.values ?? {}, before);
  if (!typed.ok) return typed;
  return {
    ok: true as const,
    data: {
      name,
      category: clean(input.category, 60),
      identifier: clean(input.identifier, 160),
      ...typed.columns,
      ...(input.status ? { status: input.status } : {}),
      acquisition_cost: toReais(toCents(input.acquisitionCost)),
      target_sale_price: input.targetSalePrice === null || input.targetSalePrice === undefined ? null : toReais(toCents(input.targetSalePrice)),
      description: clean(input.description, 1000),
    },
  };
}

/** `costTypes`: os tipos de custo que a mercadoria aceita (costTypesOf). */
export function validateCost(cost: ItemCostInput, costTypes: string[]): { ok: true; data: { category: string; description: string; amount: number } } | { ok: false; error: string } {
  const category = costTypes.find((c) => c === cost.category);
  if (!cost.category) return { ok: false, error: 'Escolha o tipo de custo.' };
  if (!category) return { ok: false, error: `O custo “${String(cost.category).slice(0, 40)}” não existe neste tipo de mercadoria. Remova e adicione de novo.` };
  if (!(cost.amount > 0) || !Number.isFinite(cost.amount)) return { ok: false, error: 'Informe o valor do custo.' };
  return { ok: true, data: { category, description: clean(cost.description, 200) ?? category, amount: toReais(toCents(cost.amount)) } };
}

/** Custo total = compra + custos agregados (mesma regra do CMV do executor). */
export function itemTotalCost(acquisitionCost: number, costs: Array<{ amount: number }>): number {
  return toReais(calculateItemCMVCents(toCents(acquisitionCost), costs.map((c) => ({ amountCents: toCents(c.amount) }))));
}

/** Margem = venda − custo total; a porcentagem é sobre o preço de venda. */
export function saleMargin(salePrice: number, totalCost: number): { value: number; percent: number | null } {
  const sale = toCents(salePrice);
  const margin = sale - toCents(totalCost);
  return { value: toReais(margin), percent: sale > 0 ? Math.round((margin / sale) * 1000) / 10 : null };
}

async function audit(supabase: SupabaseClient, userId: string, entity: string, id: string, action: string, after: unknown, before?: unknown) {
  await supabase.from('audit_log').insert({
    user_id: userId,
    entity_name: entity,
    entity_id: id,
    action_type: action,
    source: 'MANUAL_WEB',
    payload_before: before ?? null,
    payload_after: after,
  });
}

const readTypes = (supabase: SupabaseClient) => listItemTypes(supabase).catch(() => null);
const TYPE_UNREAD = { ok: false as const, error: 'Não consegui consultar o tipo da mercadoria. Tente de novo.' };

export async function createItem(
  supabase: SupabaseClient,
  userId: string,
  input: ItemInput,
  costs: ItemCostInput[] = []
): Promise<{ ok: true; itemId: string; costsSaved: boolean } | { ok: false; error: string }> {
  const types = await readTypes(supabase);
  if (!types) return TYPE_UNREAD;
  const valid = validateItemInput(input, fieldsOfType(types, input.category));
  if (!valid.ok) return valid;
  const badPhotos = input.photos && checkPhotos(input.photos);
  if (badPhotos) return { ok: false, error: badPhotos };
  const row = { ...valid.data, ...(input.photos?.length ? photoColumns(input.photos) : {}), ...(input.forPurchase ? { status: 'em_preparacao', acquisition_cost: 0, cost_pending: true } : {}) };
  const validCosts = costs.map((c) => validateCost(c, costTypesOf(types, input.category)));
  const badCost = validCosts.find((c) => !c.ok);
  if (badCost && !badCost.ok) return { ok: false, error: badCost.error };

  const { data, error } = await supabase
    .from('items')
    .insert({ user_id: userId, status: 'disponivel', ...row })
    .select('id')
    .single();
  if (error || !data) return { ok: false, error: 'Não consegui salvar a mercadoria. Tente de novo.' };
  await audit(supabase, userId, 'items', data.id, 'CREATE_ITEM', row);

  let costsSaved = true;
  const rows = validCosts.filter((c) => c.ok).map((c) => ({ user_id: userId, item_id: data.id, ...(c as { data: { category: string; description: string; amount: number } }).data }));
  if (rows.length > 0) {
    const { error: costError } = await supabase.from('item_costs').insert(rows);
    costsSaved = !costError;
    if (!costError) await audit(supabase, userId, 'items', data.id, 'ADD_ITEM_COST', rows);
  }
  return { ok: true, itemId: data.id, costsSaved };
}

export async function updateItem(
  supabase: SupabaseClient,
  userId: string,
  itemId: string,
  input: ItemInput
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [types, { data: before }] = await Promise.all([readTypes(supabase), supabase.from('items').select('*').eq('id', itemId).maybeSingle()]);
  if (!types) return TYPE_UNREAD;
  if (!before) return { ok: false, error: 'Mercadoria não encontrada.' };
  const valid = validateItemInput(input, fieldsOfType(types, input.category), before);
  if (!valid.ok) return valid;
  if (!['disponivel', 'reservado', 'em_preparacao'].includes(before.status)) {
    return { ok: false, error: 'Mercadoria já vendida não pode ser alterada.' };
  }

  // Quem digita o custo aqui resolve a pendência
  const patch = { ...valid.data, ...(before.cost_pending && valid.data.acquisition_cost > 0 ? { cost_pending: false } : {}) };
  const { error } = await supabase.from('items').update(patch).eq('id', itemId).in('status', ['disponivel', 'reservado', 'em_preparacao']);
  if (error) return { ok: false, error: 'Não consegui salvar as alterações.' };
  await audit(supabase, userId, 'items', itemId, 'UPDATE_ITEM', patch, before);
  return { ok: true };
}

export async function addItemCost(
  supabase: SupabaseClient,
  userId: string,
  itemId: string,
  cost: ItemCostInput
): Promise<{ ok: true } | { ok: false; error: string }> {
  const [types, { data: item }] = await Promise.all([readTypes(supabase), supabase.from('items').select('id, status, category').eq('id', itemId).maybeSingle()]);
  if (!types) return TYPE_UNREAD;
  if (!item) return { ok: false, error: 'Mercadoria não encontrada.' };
  if (item.status === 'vendido') return { ok: false, error: 'Mercadoria já vendida: o custo do negócio já foi apurado.' };
  const valid = validateCost(cost, costTypesOf(types, item.category));
  if (!valid.ok) return valid;

  const { data, error } = await supabase.from('item_costs').insert({ user_id: userId, item_id: itemId, ...valid.data }).select('id').single();
  if (error || !data) return { ok: false, error: 'Não consegui salvar o custo.' };
  await audit(supabase, userId, 'item_costs', data.id, 'ADD_ITEM_COST', valid.data);
  return { ok: true };
}

/** Informa o custo de mercadoria vendida sem custo e reconhece o lucro dos negócios (RPC resolve_item_cost). */
export async function resolveItemCost(
  supabase: SupabaseClient,
  itemId: string,
  acquisitionCost: number,
  source: 'manual' = 'manual'
): Promise<{ ok: true; deals: Array<{ dealId: string; recognizedProfit: number }> } | { ok: false; error: string }> {
  if (!(acquisitionCost >= 0) || !Number.isFinite(acquisitionCost)) return { ok: false, error: 'Informe quanto você pagou.' };
  const { data, error } = await supabase.rpc('resolve_item_cost', {
    p_payload: { item_id: itemId, acquisition_cost: toReais(toCents(acquisitionCost)), source },
  });
  if (error) {
    if (error.hint === 'COST_ALREADY_SET') return { ok: false, error: 'O custo dessa mercadoria já foi informado.' };
    return { ok: false, error: 'Não consegui salvar o custo. Nada foi alterado.' };
  }
  const res = data as { deals: Array<{ deal_id: string; recognized_profit: number }> };
  return { ok: true, deals: (res.deals ?? []).map((d) => ({ dealId: d.deal_id, recognizedProfit: Number(d.recognized_profit) })) };
}

export async function removeItemCost(
  supabase: SupabaseClient,
  userId: string,
  costId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: cost } = await supabase.from('item_costs').select('id, item_id, category, description, amount, items(status)').eq('id', costId).maybeSingle();
  if (!cost) return { ok: false, error: 'Custo não encontrado.' };
  if ((cost as unknown as { items: { status: string } | null }).items?.status === 'vendido') {
    return { ok: false, error: 'Mercadoria já vendida: o custo não pode mais ser removido.' };
  }
  const { error } = await supabase.from('item_costs').delete().eq('id', costId);
  if (error) return { ok: false, error: 'Não consegui remover o custo.' };
  await audit(supabase, userId, 'item_costs', costId, 'REMOVE_ITEM_COST', null, cost);
  return { ok: true };
}

/**
 * Vincula uma mercadoria AVULSA (vendida sem estar no estoque) a uma do estoque: o negócio passa a
 * apontar para ela, que vira vendida, e o lucro é recalculado com o custo real (RPC merge_provisional_item).
 */
export async function mergeProvisionalItem(
  supabase: SupabaseClient,
  sourceId: string,
  targetId: string
): Promise<{ ok: true; targetId: string } | { ok: false; error: string }> {
  if (!sourceId || !targetId || sourceId === targetId) return { ok: false, error: 'Escolha a mercadoria do estoque.' };
  const { error } = await supabase.rpc('merge_provisional_item', { p_payload: { source_id: sourceId, target_id: targetId } });
  if (error) {
    if (error.hint === 'NOT_PROVISIONAL') return { ok: false, error: 'Só mercadoria avulsa pode ser vinculada.' };
    if (error.hint === 'TARGET_UNAVAILABLE') return { ok: false, error: 'Escolha uma mercadoria disponível no estoque.' };
    return { ok: false, error: 'Não consegui vincular. Nada foi alterado.' };
  }
  return { ok: true, targetId };
}

/** Confirma a mercadoria avulsa como cadastro (pode corrigir o nome). O custo, se pendente, vai por resolveItemCost. */
export async function confirmProvisionalItem(
  supabase: SupabaseClient,
  userId: string,
  itemId: string,
  name: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const clean = name.trim().slice(0, 160);
  if (!clean) return { ok: false, error: 'Informe o nome da mercadoria.' };
  const { data, error } = await supabase
    .from('items')
    .update({ name: clean, is_provisional: false })
    .eq('id', itemId)
    .eq('is_provisional', true)
    .select('id');
  if (error || !data || data.length === 0) return { ok: false, error: 'Não consegui confirmar essa mercadoria.' };
  await audit(supabase, userId, 'items', itemId, 'CONFIRM_PROVISIONAL_ITEM', { name: clean });
  return { ok: true };
}
