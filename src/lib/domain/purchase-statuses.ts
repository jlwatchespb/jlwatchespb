// Status do pedido de compra cadastrados em Configurações. purchases.status guarda o código.
// O nome é livre; o que o pedido permite fazer vem de `stage`.

import type { SupabaseClient } from '@supabase/supabase-js';

export const PURCHASE_STAGES = [
  { value: 'aberto', label: 'Em andamento', description: 'O pedido ainda não chegou' },
  { value: 'recebido', label: 'Recebido', description: 'Libera a entrada no estoque' },
  { value: 'cancelado', label: 'Cancelado', description: 'Trava o pedido' },
] as const;
export type PurchaseStage = (typeof PURCHASE_STAGES)[number]['value'];

export interface PurchaseStatus {
  code: string;
  name: string;
  /** #rrggbb */
  color: string;
  stage: PurchaseStage;
  active: boolean;
}

export const STATUS_COLORS = [
  { name: 'Cinza', value: '#94a3b8' },
  { name: 'Branco', value: '#ffffff' },
  { name: 'Marrom', value: '#a16207' },
  { name: 'Vermelho', value: '#ef4444' },
  { name: 'Carmim', value: '#f43f5e' },
  { name: 'Laranja', value: '#f97316' },
  { name: 'Âmbar', value: '#f59e0b' },
  { name: 'Amarelo', value: '#facc15' },
  { name: 'Limão', value: '#a3e635' },
  { name: 'Verde', value: '#22c55e' },
  { name: 'Esmeralda', value: '#10b981' },
  { name: 'Turquesa', value: '#2dd4bf' },
  { name: 'Ciano', value: '#22d3ee' },
  { name: 'Azul', value: '#3b82f6' },
  { name: 'Índigo', value: '#6366f1' },
  { name: 'Roxo', value: '#a855f7' },
  { name: 'Magenta', value: '#d946ef' },
  { name: 'Rosa', value: '#f472b6' },
];

/** Na ordem do andamento: em andamento, recebido, cancelado; dentro de cada um, a ordem de cadastro. O primeiro ativo é o do pedido novo. */
export async function listPurchaseStatuses(supabase: SupabaseClient): Promise<PurchaseStatus[]> {
  const { data, error } = await supabase.from('purchase_statuses').select('code, name, color, stage, is_active').order('position');
  if (error) throw new Error(`Falha ao consultar status do pedido: ${error.message}`);
  const all = (data ?? []).map((s) => ({ code: s.code as string, name: s.name as string, color: s.color as string, stage: s.stage as PurchaseStage, active: s.is_active as boolean }));
  return PURCHASE_STAGES.flatMap(({ value }) => all.filter((s) => s.stage === value));
}

export type PurchaseStatusInput = Pick<PurchaseStatus, 'name' | 'color' | 'stage'>;

function statusMessage(error: { hint?: string | null; code?: string } | null, name = ''): string {
  if (error?.code === '23505') return `Já existe um status chamado “${name}”.`;
  if (error?.hint === 'STATUS_IN_USE') return 'Há pedidos com este status, então o efeito dele não pode mudar. Crie outro status com o efeito que precisa.';
  if (error?.hint === 'STATUS_LAST') return 'Este é o único status ativo com este efeito. Crie ou ative outro antes.';
  return 'Não consegui salvar o status. Tente de novo.';
}

export async function savePurchaseStatus(supabase: SupabaseClient, input: PurchaseStatusInput, code?: string): Promise<{ ok: true; code: string } | { ok: false; error: string }> {
  const name = typeof input.name === 'string' ? input.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) return { ok: false, error: 'Informe o nome do status.' };
  if (name.length > 40) return { ok: false, error: 'O nome do status vai até 40 letras.' };
  if (!/^#[0-9a-f]{6}$/.test(input.color)) return { ok: false, error: 'Escolha a cor do status.' };
  if (!PURCHASE_STAGES.some((s) => s.value === input.stage)) return { ok: false, error: 'Escolha o efeito do status no pedido.' };
  const row = { name, color: input.color, stage: input.stage };
  const { data, error } = code
    ? await supabase.from('purchase_statuses').update(row).eq('code', code).select('code').maybeSingle()
    : await supabase.from('purchase_statuses').insert(row).select('code').maybeSingle();
  return error || !data ? { ok: false, error: statusMessage(error, name) } : { ok: true, code: data.code };
}

export async function setPurchaseStatusActive(supabase: SupabaseClient, code: string, active: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.from('purchase_statuses').update({ is_active: active === true }).eq('code', code).select('code').maybeSingle();
  return error || !data ? { ok: false, error: statusMessage(error) } : { ok: true };
}
