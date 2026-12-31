'use server';

import { revalidatePath } from 'next/cache';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { transactionActivity } from '@/lib/domain/transaction-activity';
import { dealFinance, openDealTitle } from '@/lib/domain/deal-finance';
import {
  financeData,
  type DealBalance,
  type FinancePage,
  type OrderBalance,
  type TransactionRow,
} from '@/lib/domain/finance';

type CommandResult = { error?: string; result?: { id: string; entry_id: string | null; entity: string } };

export async function loadFinanceData() {
  const session = await actionSession();
  if (!session) throw new Error(NOT_AUTHENTICATED);
  return financeData(session.supabase);
}

export async function loadFinancePage(
  filters: Record<string, string | number>
): Promise<{ page: FinancePage; order?: OrderBalance; deal?: DealBalance }> {
  const session = await actionSession();
  if (!session) throw new Error(NOT_AUTHENTICATED);
  const db = session.supabase;
  if (filters.deal) return dealFinance(db, String(filters.deal));
  const [page, order] = await Promise.all([
    db.rpc('finance_page', { p: filters }),
    filters.purchase ? db.from('purchase_finance').select('*').eq('id', filters.purchase).single() : null,
  ]);
  if (page.error || order?.error) throw new Error('Falha ao carregar transações.');
  return { page: page.data as FinancePage, order: order?.data as OrderBalance | undefined };
}

/** Uma linha da lista, depois de uma alteração que mantém a janela aberta. */
export async function loadTransaction(id: string) {
  const session = await actionSession();
  if (!session) throw new Error(NOT_AUTHENTICATED);
  const { data, error } = await session.supabase.from('finance_rows').select('*').eq('id', id).single();
  if (error) throw new Error('Transação indisponível.');
  return data as TransactionRow;
}

export async function loadTransactionActivity(id: string) {
  const session = await actionSession();
  if (!session) throw new Error(NOT_AUTHENTICATED);
  return transactionActivity(session.supabase, id);
}

/** Transação registrada na ficha da venda: liquida o saldo dela, das parcelas mais antigas para as mais novas. */
export async function settleDeal(dealId: string, payment: Record<string, unknown>): Promise<CommandResult> {
  const session = await actionSession();
  if (!session) return { error: NOT_AUTHENTICATED };
  const title = await openDealTitle(session.supabase, dealId);
  if (!title) return { error: 'Não há saldo em aberto. Atualize a ficha.' };
  const saved = await financeCommand({
    ...payment,
    action: 'settle',
    immediate: true,
    direction: title.direction,
    [title.direction === 'IN' ? 'receivable_id' : 'payable_id']: title.id,
  });
  if (saved.result) revalidatePath('/app', 'layout');
  return saved;
}

export async function financeCommand(p: Record<string, unknown>): Promise<CommandResult> {
  const session = await actionSession();
  if (!session) return { error: NOT_AUTHENTICATED };
  const { data, error } = await session.supabase.rpc('finance_command', { p });
  if (error) {
    if (error.code === '55P03')
      return { error: 'Outro usuário está alterando o lançamento. Atualize a lista e tente novamente.' };
    if (error.code === '23505') return { error: 'Este nome já está em uso.' };
    if (error.code === 'P0001') return { error: error.message };
    return { error: 'Confira os dados e atualize a tela. A operação não foi registrada.' };
  }
  if (['option', 'brand', 'edit', 'redistribute', 'adjust', 'unadjust', 'reparcel'].includes(String(p.action)))
    revalidatePath('/app', 'layout');
  return { result: data };
}
