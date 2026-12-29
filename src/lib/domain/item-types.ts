// Tipos de mercadoria cadastrados em Configurações, com seus campos e tipos de custo. items.category e purchase_items.item_type guardam o código.

import type { SupabaseClient } from '@supabase/supabase-js';
import { BASE_FIELDS, cleanFields, MAX_OPTIONS, uniqueNames, type ItemField } from './item-fields';

export interface ItemType {
  code: string;
  name: string;
  fields: ItemField[];
  /** Nomes oferecidos ao adicionar um custo; o custo guarda o próprio nome. */
  costTypes: string[];
  active: boolean;
}

export async function listItemTypes(supabase: SupabaseClient): Promise<ItemType[]> {
  const { data, error } = await supabase.from('item_types').select('code, name, fields, cost_types, is_active');
  if (error) throw new Error(`Falha ao consultar tipos de mercadoria: ${error.message}`);
  return (data ?? [])
    .map((t) => ({ code: t.code as string, name: t.name as string, fields: t.fields as ItemField[], costTypes: t.cost_types as string[], active: t.is_active as boolean }))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
}

/** Campos que a mercadoria mostra; sem tipo (ou de tipo que não existe mais), só marca e modelo. */
export const fieldsOfType = (types: ItemType[], code: string | null | undefined): ItemField[] => types.find((t) => t.code === code)?.fields ?? BASE_FIELDS;

/** Tipos de custo que a mercadoria aceita; sem tipo (ou de tipo que não existe mais), os de todos os tipos ativos. */
export const costTypesOf = (types: ItemType[], code: string | null | undefined): string[] =>
  types.find((t) => t.code === code)?.costTypes ?? uniqueNames(types.filter((t) => t.active).flatMap((t) => t.costTypes));

/** Loja com um tipo só já começa com ele escolhido. */
export function onlyItemType(types: ItemType[]): string {
  const active = types.filter((t) => t.active);
  return active.length === 1 ? active[0].code : '';
}

export const itemTypeName = (types: ItemType[], code: string | null): string | null => (code ? types.find((t) => t.code === code)?.name ?? code : null);

/** Opções de um campo de escolha: tipos ativos + o que já está em uso, mesmo desativado. */
export function itemTypeOptions(types: ItemType[], current?: string | null): Array<{ value: string; label: string }> {
  const options = types.filter((t) => t.active || t.code === current).map((t) => ({ value: t.code, label: t.name }));
  if (current && !options.some((o) => o.value === current)) options.push({ value: current, label: current });
  return options;
}

export interface ItemTypeInput {
  name: string;
  fields: ItemField[];
  costTypes: string[];
}

type Result = { ok: true } | { ok: false; error: string };

export async function saveItemType(supabase: SupabaseClient, input: ItemTypeInput, code?: string): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
  const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) return { ok: false, error: 'Informe o nome do tipo.' };
  if (name.length > 40) return { ok: false, error: 'O nome do tipo vai até 40 letras.' };
  const checked = cleanFields(input.fields);
  if (!checked.ok) return checked;
  if (!Array.isArray(input.costTypes)) return { ok: false, error: 'Confira os tipos de custo.' };
  const costTypes = uniqueNames(input.costTypes);
  const long = costTypes.find((c) => c.length > 40);
  if (long) return { ok: false, error: `Tipo de custo “${long.slice(0, 40)}…”: o nome vai até 40 letras.` };
  if (costTypes.length > MAX_OPTIONS) return { ok: false, error: `Use até ${MAX_OPTIONS} tipos de custo.` };
  const row = { name, fields: checked.fields, cost_types: costTypes };
  const { data, error } = code
    ? await supabase.from('item_types').update(row).eq('code', code).select('code').maybeSingle()
    : await supabase.from('item_types').insert(row).select('code').maybeSingle();
  if (error?.code === '23505') return { ok: false, error: `Já existe um tipo chamado “${name}”.` };
  return error || !data ? { ok: false, error: 'Não consegui salvar o tipo. Tente de novo.' } : { ok: true, code: data.code };
}

export async function setItemTypeActive(supabase: SupabaseClient, code: string, active: boolean): Promise<Result> {
  const { data, error } = await supabase.from('item_types').update({ is_active: active === true }).eq('code', code).select('code').maybeSingle();
  return error || !data ? { ok: false, error: 'Não consegui mudar o tipo. Tente de novo.' } : { ok: true };
}
