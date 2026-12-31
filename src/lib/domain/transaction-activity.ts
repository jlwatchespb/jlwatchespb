import type { SupabaseClient } from '@supabase/supabase-js';
import { formatBRL } from '../format';
import { composeAddress, type AddressParts } from './customers';
import type { OrderBalance, TransactionRow } from './finance';
import type { LinkedParty } from './finance-party';
import { adjustmentKinds, type AdjustmentLine } from './finance-adjustments';

type Event = { created_at: string; user_id: string };
type Payment = { settlement_id: string | null; payment_date: string; reversal_of: string | null; id: string };
type Installment = {
  id: string;
  installment_number: number;
  total_installments: number;
  original_value: number;
  paid_value: number;
  adjusted_value: number;
  /** Juros e outros acréscimos, já somados em `original_value`. */
  added_value: number;
  balance: number;
  due_date: string;
  status: string;
  payments: Payment[];
  adjustments: { id: string }[];
  finance_adjustments: AdjustmentLine[];
  finance_row_details: { description: string }[];
};
type Title = Event & {
  id: string;
  deal_id: string | null;
  finance_entry_id: string | null;
  total_amount: number;
  paid_amount: number;
  balance: number;
  finance_entries: { description: string; canceled_at: string | null } | null;
  installments: Installment[];
  settlements: (Event & { id: string; kind: string; amount: number; reversal_of: string | null; replaced: boolean })[];
};
export type HistoryEvent = Event & {
  label: string;
  amount?: number;
  detail?: string;
  /** Valor antes e depois da alteração. */
  amounts?: [number, number];
  /** A alteração trocou o pagador ou recebedor. */
  party?: boolean;
};
type Change = Event & {
  action_type: string;
  fields: string[] | null;
  before_amount: string | null;
  after_amount: string | null;
  reason: string | null;
};
export type ScheduledPart = Omit<Installment, 'payments' | 'adjustments' | 'finance_row_details' | 'finance_adjustments'> & {
  current: boolean;
  /** Parcela do mesmo lançamento (um pedido reúne parcelas de vários). */
  own: boolean;
  /** Parcela deste lançamento, sem baixas nem abatimentos: valor e vencimento podem ser redistribuídos. */
  adjustable: boolean;
  /** Pode ser refeita no reparcelamento: em aberto e sem acréscimo ou desconto lançado. */
  open: boolean;
  description: string;
  lastPayment?: string;
};

/** Cadastro completo de quem está vinculado à transação. */
export type Contact = {
  kind: LinkedParty['kind'];
  id: string;
  name: string;
  /** Apelido, nome fantasia ou razão social. */
  otherName: string | null;
  document: string | null;
  phone: string | null;
  email: string | null;
  contactName: string | null;
  address: string | null;
};
/** Pedido, venda ou troca que gerou a transação. */
export type SourceDocument = {
  kind: 'Pedido' | 'Venda' | 'Troca' | 'Compra';
  number: string;
  href: string;
  status: string;
  total: number;
  date: string;
  remaining?: number;
};
export type TitlePayment = Pick<TransactionRow, 'id' | 'date' | 'amount' | 'account_id' | 'method_id'>;

type Summary = {
  dealId: string | null;
  history: HistoryEvent[];
  /** Conta a pagar ou a receber da qual esta transação faz parte. */
  title?: { description: string; total: number; paid: number; balance: number };
  /** Baixa que gerou esta movimentação de caixa. */
  settlement?: Event & { due: string | null };
  /** Acréscimos e descontos desta transação. Os da parcela já baixada só mudam depois de estornar a baixa. */
  adjustments: (AdjustmentLine & { removable: boolean })[];
  schedule?: {
    total: number;
    paid: number;
    remaining: number;
    pending: number;
    installments: ScheduledPart[];
  };
};
export type TransactionActivity = Summary & {
  contact: Contact | null;
  /** Usuário vinculado, sozinho ou junto com o cadastro acima. */
  user: Contact | null;
  source: SourceDocument | null;
  /** Baixas válidas do título, da mais antiga para a mais nova. */
  payments: TitlePayment[];
};

const changeLabels: Record<string, string> = {
  FINANCE_CANCEL: 'Transação cancelada',
  FINANCE_REPLACE: 'Lançamento substituído',
  FINANCE_DISTRIBUTE: 'Parcelas ajustadas',
  FINANCE_REPARCEL: 'Parcelas refeitas',
};
function changeEvent(change: Change): HistoryEvent {
  const before = Number(change.before_amount);
  const after = Number(change.after_amount);
  const amounts: HistoryEvent['amounts'] = before && after && before !== after ? [before, after] : undefined;
  return {
    created_at: change.created_at,
    user_id: change.user_id,
    label: changeLabels[change.action_type] ?? 'Lançamento alterado',
    amounts,
    party: change.fields?.some((f) => f === 'Contraparte' || f === 'Usuário pagador'),
    detail:
      [
        amounts && `De ${formatBRL(amounts[0])} para ${formatBRL(amounts[1])}`,
        change.fields?.map((f) => (f === 'Usuário pagador' ? 'Usuário vinculado' : f)).join(', '),
        change.reason,
      ]
        .filter(Boolean)
        .join(' · ') || undefined,
  };
}
/** Cada linha conta quando entrou e, se foi o caso, quando saiu. */
const lineEvents = (lines: AdjustmentLine[]): HistoryEvent[] =>
  lines.flatMap(({ kind, amount, created_at, user_id, removed_at, removed_by }) => {
    const { label, addition } = adjustmentKinds[kind];
    const name = addition ? 'Acréscimo' : 'Desconto';
    return [
      { created_at, user_id, amount, label: `${name} lançado`, detail: label },
      ...(removed_at
        ? [{ created_at: removed_at, user_id: removed_by ?? user_id, amount, label: `${name} removido`, detail: label }]
        : []),
    ];
  });
const newestFirst = (a: Event, b: Event) => Date.parse(b.created_at) - Date.parse(a.created_at);

type SettledLine = AdjustmentLine & { movement_id: string };

export function summarizeActivity(
  row: Pick<TransactionRow, 'id' | 'entry_id' | 'settlement_id' | 'realized' | 'origin'>,
  titles: Title[],
  changes: Change[],
  order?: Pick<OrderBalance, 'cost' | 'paid' | 'remaining' | 'pending'>,
  /** Descontos das baixas deste título, com a baixa de cada um. */
  settled: SettledLine[] = []
): Summary {
  const title = titles.find((t) => t.finance_entry_id === row.entry_id);
  if (!title) throw new Error('Transação indisponível.');
  const lines = [...title.installments.flatMap((i) => i.finance_adjustments ?? []), ...settled];
  const history: HistoryEvent[] = [
    { created_at: title.created_at, user_id: title.user_id, label: 'Lançamento registrado' },
    ...changes.map(changeEvent),
    ...lineEvents(lines),
  ];
  // O abatimento de cada linha já aparece com o nome dela, e a baixa refeita por causa de um desconto não é outra baixa
  const linked = new Set(lines.map((line) => line.settlement_id));
  for (const event of title.settlements) {
    if (event.replaced || linked.has(event.id) || (event.reversal_of && linked.has(event.reversal_of))) continue;
    const kind = event.kind === 'payment' ? 'baixa' : 'abatimento';
    history.push({
      created_at: event.created_at,
      user_id: event.user_id,
      amount: event.amount,
      label: event.reversal_of ? 'Estorno de ' + kind : kind === 'baixa' ? 'Baixa registrada' : 'Abatimento registrado',
    });
  }
  history.sort(newestFirst);
  // Uma baixa pode envolver várias parcelas, e cada parcela pode ter várias baixas.
  const installments = titles
    .filter((t) => !t.finance_entries?.canceled_at)
    .flatMap((t) =>
      t.installments
        .filter((i) => i.status !== 'canceled')
        .map(({ payments, adjustments, finance_row_details: details, finance_adjustments: own = [], ...item }) => {
          const touched = own.some((line) => !line.removed_at);
          const reversed = new Set(payments.map((p) => p.reversal_of).filter(Boolean));
          const dates = payments.filter((p) => !p.reversal_of && !reversed.has(p.id)).map((p) => p.payment_date);
          return {
            ...item,
            description: details[0]?.description ?? t.finance_entries?.description ?? row.origin,
            own: t === title,
            adjustable:
              t === title &&
              ['pending', 'overdue'].includes(item.status) &&
              item.balance === item.original_value &&
              !touched &&
              !payments.length &&
              !adjustments.length,
            open: t === title && !touched && item.balance > 0 && item.status !== 'renegotiated',
            current: row.realized
              ? Boolean(row.settlement_id && payments.some((p) => p.settlement_id === row.settlement_id))
              : item.id === row.id,
            lastPayment: dates.sort().at(-1),
          };
        })
    )
    .sort((a, b) => a.due_date.localeCompare(b.due_date) || a.installment_number - b.installment_number);

  const settlement = title.settlements.find((s) => s.id === row.settlement_id);
  const dues = installments.filter((i) => i.own && i.current).map((i) => i.due_date);
  const current = new Set(installments.filter((i) => i.own && i.current).map((i) => i.id));
  return {
    dealId: title.deal_id,
    history,
    title: {
      description: title.finance_entries?.description ?? row.origin,
      total: title.total_amount,
      paid: title.paid_amount,
      balance: title.balance,
    },
    settlement: settlement && {
      created_at: settlement.created_at,
      user_id: settlement.user_id,
      due: dues.sort().at(0) ?? null,
    },
    adjustments: [
      ...title.installments
        .filter((i) => current.has(i.id))
        .flatMap((i) => i.finance_adjustments ?? [])
        .map((line) => ({ ...line, removable: !row.realized })),
      ...settled.filter((line) => line.movement_id === row.id).map((line) => ({ ...line, removable: true })),
    ].filter((line) => !line.removed_at),
    schedule: {
      total: order?.cost ?? title.total_amount,
      paid: order?.paid ?? title.paid_amount,
      remaining: order?.remaining ?? title.balance,
      pending: order?.pending ?? title.balance,
      installments,
    },
  };
}

const lineColumns =
  'id,user_id,created_at,removed_at,removed_by,settlement_id,kind,mode,informed,amount,brand_id,card_installments';

async function changesOf(db: SupabaseClient, ids: string[]) {
  const { data, error } = await db.from('finance_change_history').select('*').in('entity_id', ids);
  if (error) throw new Error('Falha ao consultar o histórico.');
  return data as Change[];
}

const addressColumns = 'country,postal_code,street,street_number,complement,district,city,state';
type ContactRow = AddressParts & Record<'id' | 'name' | 'document' | 'phone' | 'email', string | null>;

async function loadContact(db: SupabaseClient, kind: Contact['kind'], id: string | null): Promise<Contact | null> {
  if (!id) return null;
  const empty = { otherName: null, document: null, contactName: null, address: null };
  if (kind === 'user') {
    const { data, error } = await db.from('profiles').select('id,full_name,email,phone').eq('id', id).maybeSingle();
    if (error) throw new Error('Falha ao consultar o usuário vinculado.');
    return (
      data && { ...empty, kind, id, name: data.full_name || data.email || 'Usuário', phone: data.phone, email: data.email }
    );
  }
  const { data, error } =
    kind === 'customer'
      ? await db
          .from('customers')
          .select(`id,name,other_name:trade_name,document,phone,email,full_address:address,${addressColumns}`)
          .eq('id', id)
          .maybeSingle()
      : await db
          .from('suppliers')
          .select(`id,name:title,other_name:legal_name,document,phone,email,contact_name,${addressColumns}`)
          .eq('id', id)
          .maybeSingle();
  if (error) throw new Error('Falha ao consultar o cadastro vinculado.');
  if (!data) return null;
  const row = data as unknown as ContactRow & { other_name: string | null; contact_name?: string; full_address?: string };
  return {
    kind,
    id,
    name: row.name || row.other_name || row.document || 'Sem nome',
    otherName: row.name ? row.other_name : null,
    document: row.document,
    phone: row.phone,
    email: row.email,
    contactName: row.contact_name ?? null,
    // Sem rua não há endereço em uma linha, mas cidade e estado ainda dizem de onde é
    address: composeAddress(row) ?? row.full_address ?? ([row.city, row.state].filter(Boolean).join('/') || null),
  };
}

const dealStatus: Record<string, string> = {
  pendente: 'Pendente',
  concluida: 'Concluída',
  renegociada: 'Renegociada',
  cancelada: 'Cancelada',
};
async function loadPurchase(db: SupabaseClient, id: string, order: OrderBalance): Promise<SourceDocument> {
  const { data, error } = await db
    .from('purchases')
    .select('number,ordered_on,purchase_statuses(name)')
    .eq('id', id)
    .single<{ number: number; ordered_on: string; purchase_statuses: { name: string } }>();
  if (error) throw new Error('Falha ao consultar o pedido.');
  return {
    kind: 'Pedido',
    number: String(data.number),
    href: '/app/compras/' + id,
    status: data.purchase_statuses.name,
    total: order.cost,
    remaining: order.remaining,
    date: data.ordered_on,
  };
}
async function loadDeal(db: SupabaseClient, id: string): Promise<SourceDocument> {
  const { data, error } = await db.from('deals').select('deal_type,deal_date,total_value,status').eq('id', id).single();
  if (error) throw new Error('Falha ao consultar a venda.');
  return {
    kind: data.deal_type === 'troca' ? 'Troca' : data.deal_type === 'compra' ? 'Compra' : 'Venda',
    number: id.slice(0, 8).toUpperCase(),
    href: '/app/vendas/' + id,
    status: dealStatus[data.status] ?? data.status,
    total: Number(data.total_value),
    date: data.deal_date,
  };
}

async function titlePayments(db: SupabaseClient, settlements: string[]) {
  if (!settlements.length) return [];
  const { data, error } = await db
    .from('finance_rows')
    .select('id,date,amount,account_id,method_id')
    .in('settlement_id', settlements)
    .eq('status', 'paid')
    .order('date');
  if (error) throw new Error('Falha ao consultar os pagamentos do título.');
  return data as TitlePayment[];
}

async function settledLines(db: SupabaseClient, settlements: string[]) {
  if (!settlements.length) return [];
  const { data, error } = await db
    .from('finance_adjustments')
    .select(`${lineColumns},movement_id,cash_movements!inner(settlement_id)`)
    .in('cash_movements.settlement_id', settlements)
    .order('created_at');
  if (error) throw new Error('Falha ao consultar os descontos das baixas.');
  return data as unknown as SettledLine[];
}

export async function transactionActivity(db: SupabaseClient, id: string): Promise<TransactionActivity> {
  const { data, error } = await db.from('finance_rows').select('*').eq('id', id).single();
  if (error) throw new Error('Transação indisponível.');
  const row = data as TransactionRow;
  const contacts = Promise.all([
    loadContact(db, row.supplier_id ? 'supplier' : 'customer', row.supplier_id ?? row.customer_id),
    loadContact(db, 'user', row.linked_user_id),
  ]);
  const [summary, [contact, user]] = await Promise.all([summaryOf(db, row), contacts]);
  return { ...summary, contact, user };
}

async function summaryOf(db: SupabaseClient, row: TransactionRow): Promise<Omit<TransactionActivity, 'contact' | 'user'>> {
  if (row.realized && !row.settlement_id) {
    const [cash, previous, settled] = await Promise.all([
      db.from('cash_movements').select('deal_id').eq('id', row.id).single<{ deal_id: string | null }>(),
      // Lançar um desconto refaz o movimento: as alterações antigas estão no nome dos anteriores
      db.from('cash_movements').select('id').eq('replaced_by', row.id),
      db.from('finance_adjustments').select(lineColumns).eq('movement_id', row.id).order('created_at'),
    ]);
    if (cash.error || previous.error || settled.error) throw new Error('Movimento indisponível.');
    const lines = settled.data as AdjustmentLine[];
    const changes = await changesOf(db, [row.id, ...previous.data.map((c) => c.id as string)]);
    const { deal_id: dealId } = cash.data;
    return {
      dealId,
      source: dealId ? await loadDeal(db, dealId) : null,
      payments: [],
      adjustments: lines.filter((line) => !line.removed_at).map((line) => ({ ...line, removable: true })),
      history: [
        { created_at: row.created_at, user_id: row.user_id, label: 'Movimento registrado', amount: row.gross_amount },
        ...changes.map(changeEvent),
        ...lineEvents(lines),
      ].sort(newestFirst),
    };
  }
  // Pedidos sempre geram contas a pagar. Nos demais casos, um estorno pode inverter a direção no caixa.
  let table = 'payables';
  let titleId: string | undefined;
  if (!row.purchase_id) {
    const source = await db
      .from(row.realized ? 'settlements' : 'installments')
      .select('payable_id,receivable_id')
      .eq('id', row.settlement_id ?? row.id)
      .single();
    if (source.error) throw new Error('Não foi possível consultar o título.');
    const { payable_id, receivable_id } = source.data;
    table = payable_id ? 'payables' : 'receivables';
    titleId = payable_id ?? receivable_id;
  }
  const titleQuery = db.from(table).select(`
    id,deal_id,finance_entry_id,total_amount,paid_amount,balance,created_at,user_id,
    finance_entries${row.purchase_id ? '!inner' : ''}(description,canceled_at),
    installments(id,installment_number,total_installments,original_value,paid_value,adjusted_value,added_value,balance,due_date,status,
      finance_adjustments(${lineColumns}),payments(id,settlement_id,payment_date,reversal_of),adjustments(id),finance_row_details(description)),
    settlements(id,created_at,user_id,kind,amount,reversal_of,replaced)`);
  const [titles, order] = await Promise.all([
    row.purchase_id ? titleQuery.eq('finance_entries.purchase_id', row.purchase_id) : titleQuery.eq('id', titleId),
    row.purchase_id ? db.from('purchase_finance').select('*').eq('id', row.purchase_id).single() : null,
  ]);
  if (titles.error || order?.error) throw new Error('Falha ao consultar as parcelas.');
  const list = titles.data as unknown as Title[];
  // Lançamentos avulsos e de pedidos registram as edições no título. Nas vendas, elas ficam na parcela ou na baixa.
  const ids = row.entry_id ? [row.entry_id] : [row.id, ...list.flatMap((t) => [t.id, ...t.installments.map((i) => i.id)])];
  const balance = order?.data as OrderBalance | undefined;
  const title = list.find((t) => t.finance_entry_id === row.entry_id);
  const settlements = title?.settlements.filter((s) => s.kind === 'payment' && !s.reversal_of && !s.replaced) ?? [];
  const settlementIds = settlements.map((s) => s.id);
  const [changes, payments, settled, source] = await Promise.all([
    changesOf(db, [...new Set(ids)]),
    titlePayments(db, settlementIds),
    settledLines(db, settlementIds),
    row.purchase_id && balance
      ? loadPurchase(db, row.purchase_id, balance)
      : title?.deal_id
        ? loadDeal(db, title.deal_id)
        : null,
  ]);
  return { ...summarizeActivity(row, list, changes, balance, settled), payments, source };
}
