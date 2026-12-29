export type InstallmentReference = 'first' | 'next' | 'last' | 'overdue' | number;

export interface OpenInstallment {
  id: string;
  number: number;
  totalInstallments: number;
  originalValue: number;
  balance: number;
  dueDate: string;
  status: string;
}

export function pickInstallment(
  all: OpenInstallment[],
  ref: InstallmentReference | undefined,
  today: string = new Date().toISOString().slice(0, 10)
): { installment?: OpenInstallment; error?: string } {
  if (ref === undefined) return {};
  const open = all.filter((i) => i.status !== 'paid' && i.status !== 'canceled' && i.balance > 0);

  if (ref === 'first' || typeof ref === 'number') {
    const n = ref === 'first' ? 1 : ref;
    const inst = all.find((i) => i.number === n);
    if (!inst) return { error: `Essa dívida não tem parcela ${n}.` };
    if (inst.status === 'renegotiated') return { error: `A parcela ${n} foi renegociada.` };
    if (!open.includes(inst)) return { error: `A parcela ${n} já está quitada.` };
    return { installment: inst };
  }
  if (ref === 'next') return open[0] ? { installment: open[0] } : { error: 'Não há parcela em aberto.' };
  if (ref === 'last') return open.length > 0 ? { installment: open[open.length - 1] } : { error: 'Não há parcela em aberto.' };
  const overdue = open.filter((i) => i.dueDate < today);
  return overdue[0] ? { installment: overdue[0] } : { error: 'Não há parcela atrasada nessa dívida.' };
}
export interface ReversibleSettlement {
  id: string;
  kind: 'payment' | 'adjustment';
  amount: number;
  createdAt: string;
  receivableId: string | null;
}

export const REVERSAL_RECENT_WINDOW_MS = 30 * 60 * 1000;

export function pickSettlement(
  rows: ReversibleSettlement[],
  filter: { amount?: number; kind?: 'payment' | 'adjustment' },
  now: number = Date.now()
): { status: 'resolved'; settlement: ReversibleSettlement } | { status: 'ambiguous' | 'not_found'; matches: ReversibleSettlement[] } {
  let matches = rows.filter((r) => (!filter.kind || r.kind === filter.kind));
  if (filter.amount !== undefined) {
    matches = matches.filter((r) => Math.round(r.amount * 100) === Math.round(filter.amount! * 100));
  } else {
    matches = matches.filter((r) => now - new Date(r.createdAt).getTime() <= REVERSAL_RECENT_WINDOW_MS);
  }
  if (matches.length === 1) return { status: 'resolved', settlement: matches[0] };
  return { status: matches.length === 0 ? 'not_found' : 'ambiguous', matches };
}
