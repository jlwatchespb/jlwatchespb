// Financeiro de uma venda ou troca. O vínculo vem do documento: títulos e caixa já guardam o id dela.
import type { SupabaseClient } from '@supabase/supabase-js';
import { listDeals } from './app-data';
import type { DealBalance, FinancePage, TransactionRow } from './finance';

type Title = { id: string; balance: number; installments: { id: string; balance: number; due_date: string }[] };

async function dealTitles(db: SupabaseClient, id: string) {
  const select = 'id,balance,installments(id,balance,due_date)';
  const [incoming, outgoing] = await Promise.all([
    db.from('receivables').select(select).eq('deal_id', id).gt('balance', 0).order('created_at'),
    db.from('payables').select(select).eq('deal_id', id).gt('balance', 0).order('created_at'),
  ]);
  if (incoming.error || outgoing.error) throw new Error('Falha ao carregar as parcelas da venda.');
  return [
    ...(incoming.data as Title[]).map((title) => ({ ...title, direction: 'IN' as const })),
    ...(outgoing.data as Title[]).map((title) => ({ ...title, direction: 'OUT' as const })),
  ].map((title) => ({
    ...title,
    installments: title.installments.filter((i) => i.balance > 0).sort((a, b) => a.due_date.localeCompare(b.due_date)),
  }));
}

/** Título que recebe a próxima transação registrada na venda. */
export async function openDealTitle(db: SupabaseClient, id: string) {
  return (await dealTitles(db, id)).at(0);
}

export async function dealFinance(db: SupabaseClient, id: string): Promise<{ page: FinancePage; deal: DealBalance }> {
  const [[card], titles, cash] = await Promise.all([
    listDeals(db, id),
    dealTitles(db, id),
    db.from('cash_movements').select('id').eq('deal_id', id),
  ]);
  if (!card || cash.error) throw new Error('Falha ao carregar o financeiro da venda.');
  const ids = [...cash.data.map((c) => c.id as string), ...titles.flatMap((t) => t.installments.map((i) => i.id))];
  const found = ids.length ? await db.from('finance_rows').select('*').in('id', ids) : null;
  if (found?.error) throw new Error('Falha ao carregar as transações da venda.');
  const rows = ((found?.data ?? []) as TransactionRow[]).sort(
    (a, b) => b.date.localeCompare(a.date) || Date.parse(b.created_at) - Date.parse(a.created_at)
  );
  const next = titles.at(0);
  return {
    page: {
      rows,
      count: rows.length,
      income: card.received,
      expense: card.paid,
      receivable: card.toReceive,
      payable: card.toPay,
    },
    deal: {
      id,
      label: card.typeLabel,
      title: card.title,
      customer: card.customerName,
      total: card.totalValue,
      received: card.received,
      paid: card.paid,
      toReceive: card.toReceive,
      toPay: card.toPay,
      open: next && {
        direction: next.direction,
        balance: next.balance,
        next: next.installments.at(0)?.balance ?? next.balance,
        installments: next.installments.length,
      },
    },
  };
}
