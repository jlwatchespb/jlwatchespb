// Fornecedores cadastrados em Configurações e escolhidos no pedido de compra. Nenhum campo é obrigatório; o que for preenchido é conferido.

import type { SupabaseClient } from '@supabase/supabase-js';
import { clean, digitCount, validateAddress, type AddressParts } from './customers';
import { cleanCnpj, cleanCpf, isValidCnpj, isValidCpf, maskCnpj, maskCpf } from '@/lib/document';

/** Colunas do cadastro (mesmos nomes do banco). */
export interface SupplierData extends AddressParts {
  title: string | null;
  /** Razão social ou nome completo. */
  legal_name: string | null;
  /** CPF ou CNPJ; fora do Brasil, o documento que houver. */
  document: string | null;
  state_registration: string | null;
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  website: string | null;
  notes: string | null;
}
export type SupplierInput = Partial<SupplierData>;
export type Supplier = SupplierData & { id: string; is_active: boolean };

const COLUMNS =
  'id, title, legal_name, document, state_registration, contact_name, email, phone, website, country, postal_code, street, street_number, complement, district, city, state, notes, is_active';

/** Como ele aparece nas listas, mesmo com o cadastro incompleto. */
export const supplierName = (s: Pick<SupplierData, 'title' | 'legal_name' | 'document'>) => s.title || s.legal_name || s.document || 'Fornecedor sem título';

/** Até 11 números é CPF; daí em diante (ou com letras), CNPJ. */
export const isCompanyDocument = (raw: string) => cleanCnpj(raw).length > 11 || /[a-z]/i.test(raw);
export const maskDocument = (raw: string) => (isCompanyDocument(raw) ? maskCnpj : maskCpf)(raw);

export function validateSupplier(input: SupplierInput): { ok: true; data: SupplierData } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const address = validateAddress(input);
  if (!address.ok) return address;
  let document = clean(input.document, 30);
  if (document && address.data.country === 'BR') {
    const company = isCompanyDocument(document);
    if ((company ? cleanCnpj(document).length !== 14 : cleanCpf(document).length !== 11)) return fail('CPF ou CNPJ incompleto.');
    if (!(company ? isValidCnpj : isValidCpf)(document)) return fail(`${company ? 'CNPJ' : 'CPF'} inválido. Confira os números.`);
    document = maskDocument(document);
  }
  const email = clean(input.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('E-mail inválido.');
  const phone = clean(input.phone, 30);
  if (phone && digitCount(phone) < 8) return fail('Telefone incompleto.');
  return {
    ok: true,
    data: {
      title: clean(input.title?.replace(/\s+/g, ' '), 80),
      legal_name: clean(input.legal_name, 150),
      document,
      state_registration: clean(input.state_registration, 20),
      contact_name: clean(input.contact_name, 80),
      email,
      phone,
      website: clean(input.website, 200),
      ...address.data,
      notes: clean(input.notes, 1000),
    },
  };
}

export async function listSuppliers(supabase: SupabaseClient): Promise<Supplier[]> {
  const { data, error } = await supabase.from('suppliers').select(COLUMNS);
  if (error) throw new Error(`Falha ao consultar fornecedores: ${error.message}`);
  return ((data ?? []) as unknown as Supplier[]).sort((a, b) => supplierName(a).localeCompare(supplierName(b), 'pt-BR'));
}

export interface SupplierOption {
  id: string;
  name: string;
  document: string | null;
  legalName?: string | null;
  phone?: string | null;
  email?: string | null;
  /** Cidade e estado. */
  city?: string | null;
}

/** Só os ativos podem ser vinculados. */
export async function listSupplierOptions(supabase: SupabaseClient): Promise<SupplierOption[]> {
  return (await listSuppliers(supabase))
    .filter((s) => s.is_active)
    .map((s) => ({ id: s.id, name: supplierName(s), document: s.document, legalName: s.legal_name, phone: s.phone, email: s.email, city: [s.city, s.state].filter(Boolean).join(' - ') }));
}

export async function saveSupplier(supabase: SupabaseClient, input: SupplierInput, id?: string): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const valid = validateSupplier(input);
  if (!valid.ok) return valid;
  const { data, error } = id
    ? await supabase.from('suppliers').update(valid.data).eq('id', id).select('id').maybeSingle()
    : await supabase.from('suppliers').insert(valid.data).select('id').maybeSingle();
  if (error?.code === '23505') return { ok: false, error: `Já existe um fornecedor chamado “${valid.data.title}”.` };
  return error || !data ? { ok: false, error: 'Não consegui salvar o fornecedor. Tente de novo.' } : { ok: true, id: data.id };
}

export async function setSupplierActive(supabase: SupabaseClient, id: string, active: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await supabase.from('suppliers').update({ is_active: active === true }).eq('id', id).select('id').maybeSingle();
  return error || !data ? { ok: false, error: 'Não consegui mudar o fornecedor. Tente de novo.' } : { ok: true };
}
