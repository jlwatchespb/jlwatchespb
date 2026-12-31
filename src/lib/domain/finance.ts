import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentMethod } from '@/types/domain';
import type { RelatedDocument } from './finance-document';

export type FinanceOption = {
  id: string;
  name: string;
  kind: 'account' | 'method' | 'category' | 'chart' | 'cost_center' | 'document_type';
  code: string | null;
  /** Natureza do plano de conta: receita (IN) ou despesa (OUT). */
  direction?: 'IN' | 'OUT' | null;
  active: boolean;
  is_default: boolean;
  opening_balance: number;
  balance?: number;
};
/** Bandeira de cartão de uma conta e forma de pagamento. `fees[2]` é a taxa em 3x; `null`, faixa não aceita. */
export type CardBrand = {
  id: string;
  name: string;
  account_id: string;
  method_id: string;
  fees: (number | null)[];
  active: boolean;
};
export type Option = { value: string; label: string; document?: string | null };
export type OrderBalance = {
  id: string;
  number: number;
  supplier_id: string | null;
  origin: string | null;
  stage: string;
  cost: number;
  paid: number;
  pending: number;
  remaining: number;
  available: number;
};
export type DealBalance = {
  id: string;
  label: string;
  title: string;
  customer: string;
  total: number;
  received: number;
  paid: number;
  toReceive: number;
  toPay: number;
  /** Título que recebe a próxima transação. Ausente quando não há saldo. */
  open?: { direction: 'IN' | 'OUT'; balance: number; next: number; installments: number };
};
export type FinanceData = {
  options: FinanceOption[];
  brands: CardBrand[];
  people: Option[];
  customers: Option[];
  suppliers: Option[];
  purchases: OrderBalance[];
};
export type TransactionRow = {
  id: string;
  created_at: string;
  entry_id: string | null;
  direction: 'IN' | 'OUT';
  amount: number;
  date: string;
  first_due: string | null;
  installment_number: number | null;
  total_installments: number | null;
  original_value: number | null;
  status: 'paid' | 'reversed' | 'reversal' | 'pending' | 'partial' | 'overdue';
  description: string;
  account_id: string | null;
  method_id: string | null;
  category_id: string;
  linked_user_id: string | null;
  user_id: string;
  purchase_id: string | null;
  purchase_number: number | null;
  settlement_id: string | null;
  realized: boolean;
  revision: number;
  party: string | null;
  origin: string;
  notes: string | null;
  competence: string | null;
  entry_amount: number | null;
  supplier_id: string | null;
  customer_id: string | null;
  /** Pagador ou recebedor avulso, sem cadastro. */
  party_name: string | null;
  party_document: string | null;
  chart_id: string | null;
  cost_center_id: string | null;
  document: RelatedDocument | null;
  /** Valor cobrado, antes dos descontos da própria baixa. Em `amount` está o que passou pela conta. */
  gross_amount: number;
  /** Título manual sem baixas, com plano de parcelas ainda editável. */
  editable: boolean;
  can_edit: boolean;
  entry_immediate: boolean | null;
  paid_amount: number;
};
export type FinancePage = {
  rows: TransactionRow[];
  count: number;
  income: number;
  expense: number;
  receivable: number;
  payable: number;
};
export type DocumentParent = { purchase_id: string } | { entry_id: string } | { movement_id: string };
export type DocumentInfo = {
  id: string;
  name: string;
  description: string | null;
  size: number;
  user_id: string;
  created_at: string;
  entry_id: string | null;
  movement_id: string | null;
  source?: string;
  author?: string;
};
export const documentsBucket = 'finance-documents';
export const fileTypes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
export const maxFileSize = 10 * 1024 * 1024;

export function choices(opts: FinanceOption[], kind: FinanceOption['kind'], all = false) {
  return opts.filter((o) => o.kind === kind && (all || o.active)).map((o) => ({ value: o.id, label: o.name }));
}
export function paymentCode(method?: FinanceOption): PaymentMethod {
  return (method?.code ?? 'other') as PaymentMethod;
}
export function defaultId(opts: FinanceOption[], kind: FinanceOption['kind'], code?: string) {
  const active = opts.filter((o) => o.kind === kind && o.active);
  return (active.find((o) => (code ? o.code === code : o.is_default)) ?? active[0])?.id ?? '';
}
export async function paymentOptions(db: SupabaseClient) {
  const { data, error } = await db.from('finance_options').select('*').order('name');
  if (error) throw new Error('Falha ao carregar opções financeiras.');
  return data as FinanceOption[];
}
export async function accountOptions(db: SupabaseClient) {
  const [opts, balances] = await Promise.all([paymentOptions(db), db.from('finance_balances').select('*')]);
  if (balances.error) throw new Error('Falha ao carregar saldos.');
  return opts.map((o) => ({ ...o, balance: balances.data.find((b) => b.id === o.id)?.balance as number | undefined }));
}
export async function cardBrands(db: SupabaseClient) {
  const { data, error } = await db.from('finance_card_brands').select('*').order('name');
  if (error) throw new Error('Falha ao carregar bandeiras de cartão.');
  return data as CardBrand[];
}
export async function financeData(db: SupabaseClient): Promise<FinanceData> {
  const [options, brands, users, clients, suppliers, orders] = await Promise.all([
    accountOptions(db),
    cardBrands(db),
    db.from('profiles').select('id,full_name,email').eq('is_active', true).is('removed_at', null).order('full_name'),
    db.from('customers').select('id,name,document').eq('is_active', true).order('name'),
    db.from('suppliers').select('id,title,legal_name,document').eq('is_active', true).order('title'),
    db.from('purchase_finance').select('*').order('number', { ascending: false }),
  ]);
  if (users.error || clients.error || suppliers.error || orders.error)
    throw new Error('Falha ao carregar cadastros financeiros.');
  return {
    options,
    brands,
    purchases: orders.data as OrderBalance[],
    people: users.data.map((u) => ({ value: u.id, label: u.full_name || u.email || 'Usuário' })),
    customers: clients.data.map((c) => ({ value: c.id, label: c.name, document: c.document })),
    suppliers: suppliers.data.map((s) => ({
      value: s.id,
      document: s.document,
      label: s.title || s.legal_name || s.document || 'Fornecedor',
    })),
  };
}
