// Pagador ou recebedor de uma transação: um cadastro (cliente, fornecedor ou usuário) ou nome e CPF/CNPJ digitados (`loose`).
import { isValidCnpj, isValidCpf } from '@/lib/document';
import type { TransactionRow } from './finance';
import { isCompanyDocument, maskDocument } from './suppliers';

export type LinkedParty = { kind: 'customer' | 'supplier' | 'user'; id: string; name: string; document?: string | null };
export type LooseParty = { kind: 'loose'; name: string; document: string };
export type Party = LinkedParty | LooseParty;

type PartyColumns = Pick<TransactionRow, 'customer_id' | 'supplier_id' | 'linked_user_id' | 'party_name' | 'party_document'>;

/** O usuário só é a contraparte quando está sozinho: na baixa de uma conta do fornecedor, por exemplo, os dois ficam gravados. */
export function partyOf(row: PartyColumns & Pick<TransactionRow, 'party'>): Party | null {
  const id = row.customer_id ?? row.supplier_id;
  if (id) return { kind: row.customer_id ? 'customer' : 'supplier', id, name: row.party ?? 'Cadastro inativo' };
  if (row.party_name) return { kind: 'loose', name: row.party_name, document: row.party_document ?? '' };
  return row.linked_user_id ? { kind: 'user', id: row.linked_user_id, name: 'Usuário inativo' } : null;
}

export function partyColumns(party: Party | null): PartyColumns {
  const loose = party?.kind === 'loose' ? party : null;
  return {
    customer_id: party?.kind === 'customer' ? party.id : null,
    supplier_id: party?.kind === 'supplier' ? party.id : null,
    linked_user_id: party?.kind === 'user' ? party.id : null,
    party_name: loose?.name.trim() || null,
    party_document: loose?.document.trim() ? maskDocument(loose.document) : null,
  };
}

export const sameParty = (a: Party | null, b: Party | null) =>
  JSON.stringify(partyColumns(a)) === JSON.stringify(partyColumns(b));

/** Desvincular mantém nome e documento, agora livres para corrigir. Documento que não é CPF nem CNPJ não pode ser gravado sem cadastro. */
export function unlinked({ name, document }: LinkedParty): LooseParty {
  const loose: LooseParty = { kind: 'loose', name: name.slice(0, 120), document: maskDocument(document ?? '') };
  return partyProblem(loose) ? { ...loose, document: '' } : loose;
}

/** Vale para o que foi digitado; o CPF ou CNPJ é opcional, mas precisa ser válido. */
export function partyProblem(party: Party | null): string | null {
  if (party?.kind !== 'loose') return null;
  if (!party.name.trim()) return 'Informe o nome do pagador/recebedor.';
  const document = party.document.trim();
  if (!document) return null;
  const company = isCompanyDocument(document);
  return (company ? isValidCnpj : isValidCpf)(document)
    ? null
    : `${company ? 'CNPJ' : 'CPF'} do pagador/recebedor inválido. Confira os números.`;
}
