// Tipos de mercadoria cadastrados em Configurações. items.category e purchase_items.item_type guardam o código.

import type { SupabaseClient } from '@supabase/supabase-js';

export const ITEM_TYPE_FIELDS = [
  { value: 'serie', label: 'Número de série' },
  { value: 'imei', label: 'IMEI' },
  { value: 'placa', label: 'Placa e ano' },
] as const;
export type ItemTypeField = (typeof ITEM_TYPE_FIELDS)[number]['value'];

export interface ItemType {
  code: string;
  name: string;
  fields: ItemTypeField[];
  active: boolean;
}

export async function listItemTypes(supabase: SupabaseClient): Promise<ItemType[]> {
  const { data, error } = await supabase.from('item_types').select('code, name, fields, is_active');
  if (error) throw new Error(`Falha ao consultar tipos de mercadoria: ${error.message}`);
  return (data ?? [])
    .map((t) => ({ code: t.code as string, name: t.name as string, fields: t.fields as ItemTypeField[], active: t.is_active as boolean }))
    // "Outro" fica por último em qualquer lista
    .sort((a, b) => Number(a.code === 'outro') - Number(b.code === 'outro') || a.name.localeCompare(b.name, 'pt-BR'));
}

export const itemTypeName = (types: ItemType[], code: string | null): string | null => (code ? types.find((t) => t.code === code)?.name ?? code : null);

/** Opções de um campo de escolha: tipos ativos + o que já está em uso, mesmo desativado. */
export function itemTypeOptions(types: ItemType[], current?: string | null): Array<{ value: string; label: string }> {
  const options = types.filter((t) => t.active || t.code === current).map((t) => ({ value: t.code, label: t.name }));
  if (current && !options.some((o) => o.value === current)) options.push({ value: current, label: current });
  return options;
}

type Result = { ok: true } | { ok: false; error: string };

export async function saveItemType(supabase: SupabaseClient, input: { name: string; fields: ItemTypeField[] }, code?: string): Promise<Result> {
  const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) return { ok: false, error: 'Informe o nome do tipo.' };
  if (name.length > 40) return { ok: false, error: 'O nome do tipo vai até 40 letras.' };
  if (!Array.isArray(input.fields) || input.fields.some((f) => !ITEM_TYPE_FIELDS.some((x) => x.value === f))) return { ok: false, error: 'Campo de identificação inválido.' };
  const row = { name, fields: input.fields };
  const { data, error } = code
    ? await supabase.from('item_types').update(row).eq('code', code).select('code').maybeSingle()
    : await supabase.from('item_types').insert(row).select('code').maybeSingle();
  if (error?.code === '23505') return { ok: false, error: `Já existe um tipo chamado “${name}”.` };
  return error || !data ? { ok: false, error: 'Não consegui salvar o tipo. Tente de novo.' } : { ok: true };
}

export async function setItemTypeActive(supabase: SupabaseClient, code: string, active: boolean): Promise<Result> {
  const { data, error } = await supabase.from('item_types').update({ is_active: active === true }).eq('code', code).select('code').maybeSingle();
  return error || !data ? { ok: false, error: 'Não consegui mudar o tipo. Tente de novo.' } : { ok: true };
}
