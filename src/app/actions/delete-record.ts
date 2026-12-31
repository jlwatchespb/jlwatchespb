'use server';

import { revalidatePath } from 'next/cache';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';

const linked = {
  customers: 'Este cliente tem registros vinculados. Para preservar o histórico, você pode inativá-lo no cadastro.',
  items: 'Esta mercadoria está vinculada a uma compra, venda ou troca e não pode ser excluída.',
  purchases: 'Este pedido tem vínculos com mercadorias, anexos ou histórico financeiro e não pode ser excluído.',
  suppliers: 'Este fornecedor está em uso em compras. Você pode desativá-lo na ficha.',
  item_types: 'Este tipo está em uso em mercadorias ou compras. Você pode desativá-lo na ficha.',
  purchase_statuses: 'Este status está em uso em compras. Você pode desativá-lo na ficha.',
  deals: 'Este registro possui lançamentos vinculados.',
  loan_contracts: 'Este empréstimo possui lançamentos vinculados.',
  profiles: 'Este acesso ainda está em uso.',
};

export type RecordKind = keyof typeof linked;

export async function deleteRecordAction(kind: RecordKind, key: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await actionSession();
  if (!session) return { ok: false, error: NOT_AUTHENTICATED };
  if (typeof kind !== 'string' || !Object.hasOwn(linked, kind) || typeof key !== 'string' || !/^[\w-]{1,80}$/.test(key)) {
    return { ok: false, error: 'Registro inválido.' };
  }
  const { error } = await session.supabase.rpc('delete_list_record', { p_kind: kind, p_key: key });
  if (error) {
    if (error.code === '23503') return { ok: false, error: linked[kind] };
    if (error.code === 'P0002') return { ok: false, error: 'Este registro já foi excluído. Atualize a lista.' };
    if (error.code === '42501') return { ok: false, error: NOT_AUTHENTICATED };
    if (error.hint === 'STOCKED') return { ok: false, error: 'Este pedido já deu entrada no estoque.' };
    if (error.hint === 'STATUS_LAST') return { ok: false, error: 'Mantenha pelo menos um status ativo com este efeito.' };
    if (error.hint === 'OPEN_BALANCE') return { ok: false, error: 'Ainda há saldo em aberto. Quite o saldo antes de excluir da lista.' };
    if (error.hint === 'SELF') return { ok: false, error: 'Você não pode excluir o próprio acesso.' };
    return { ok: false, error: 'Não consegui excluir o registro. Tente novamente.' };
  }
  revalidatePath('/app', 'layout');
  return { ok: true };
}
