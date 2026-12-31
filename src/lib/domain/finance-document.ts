// Dados da nota, recibo ou comprovante que justifica o lançamento.
import { moneyInputValue, parseMoneyInput } from '../format';

export type RelatedDocument = {
  type_id: string;
  number?: string;
  series?: string;
  issued_on?: string;
  /** Só referência: não altera o valor da transação. */
  amount?: number;
  key?: string;
  notes?: string;
};
export type DocumentDraft = Record<keyof RelatedDocument, string>;

export function documentDraft(doc?: RelatedDocument | null): DocumentDraft {
  return {
    type_id: doc?.type_id ?? '',
    number: doc?.number ?? '',
    series: doc?.series ?? '',
    issued_on: doc?.issued_on ?? '',
    amount: doc?.amount ? moneyInputValue(doc.amount) : '',
    key: doc?.key ?? '',
    notes: doc?.notes ?? '',
  };
}

/** `null` quando a transação não tem documento. Campos vazios não são enviados. */
export function documentPayload(draft: DocumentDraft | null): RelatedDocument | null {
  if (!draft) return null;
  const { amount, ...texts } = draft;
  const filled = Object.entries(texts).flatMap(([key, value]) => (value.trim() ? [[key, value.trim()]] : []));
  const value = parseMoneyInput(amount);
  return { type_id: '', ...Object.fromEntries(filled), ...(value ? { amount: value } : {}) };
}

export const sameDocument = (a: DocumentDraft | null, b: DocumentDraft | null) =>
  JSON.stringify(documentPayload(a)) === JSON.stringify(documentPayload(b));
