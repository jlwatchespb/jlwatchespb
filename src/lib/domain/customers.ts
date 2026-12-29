// src/lib/domain/customers.ts
// Cadastro e edição de clientes. Usado pelas ações do formulário e pelos testes E2E com o mesmo cliente
// Supabase do usuário (RLS no banco).

import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeName } from '@/lib/domain/entity-resolver';
import { isState, maskCep } from '@/lib/brazil';
import { findCountry } from '@/lib/countries';
import { cleanCnpj, cleanCpf, isValidCnpj, isValidCpf, maskCnpj, maskCpf, type PersonType } from '@/lib/document';

export interface ExtraPhone {
  phone: string;
  /** Quem costuma atender. */
  contact: string | null;
}

/** Colunas do cadastro (mesmos nomes do banco). */
export interface CustomerData {
  person_type: PersonType;
  is_active: boolean;
  name: string;
  /** Apelido (pessoa física) ou nome fantasia (pessoa jurídica). */
  trade_name: string | null;
  document: string | null;
  email: string | null;
  phone: string | null;
  extra_phones: ExtraPhone[];
  country: string;
  postal_code: string | null;
  street: string | null;
  street_number: string | null;
  complement: string | null;
  district: string | null;
  city: string | null;
  state: string | null;
  city_code: string | null;
  /** Endereço em uma linha, montado com os campos acima: é o que vai no contrato. */
  address: string | null;
  state_registration_indicator: string | null;
  state_registration: string | null;
  municipal_registration: string | null;
  photo_path: string | null;
  notes: string | null;
}

/** Só o nome é obrigatório: o cadastro rápido da venda manda nome e telefone. */
export type CustomerInput = Partial<Omit<CustomerData, 'name' | 'address'>> & { name: string };
export type CustomerRecord = CustomerData & { id: string };

export const CUSTOMER_COLUMNS =
  'id, person_type, is_active, name, trade_name, document, email, phone, extra_phones, country, postal_code, street, street_number, complement, ' +
  'district, city, state, city_code, address, state_registration_indicator, state_registration, municipal_registration, photo_path, notes';

/** Indicador de inscrição estadual, com os códigos da NF-e. */
export const REGISTRATION_INDICATORS = [
  { value: '1', label: 'Contribuinte do ICMS' },
  { value: '2', label: 'Contribuinte isento de inscrição' },
  { value: '9', label: 'Não contribuinte' },
];

export const clean = (v: string | null | undefined, max: number) => {
  const t = (v ?? '').trim();
  return t ? t.slice(0, max) : null;
};
export const digitCount = (v: string) => v.replace(/\D/g, '').length;

export type AddressParts = Pick<CustomerData, 'country' | 'postal_code' | 'street' | 'street_number' | 'complement' | 'district' | 'city' | 'state'>;

/** "Rua A, 10 - Apto 2 - Centro, João Pessoa/PB - CEP 58000-000". Sem rua não há endereço para o contrato. */
export function composeAddress(a: AddressParts): string | null {
  if (!a.street) return null;
  const place = [a.city, a.state].filter(Boolean).join('/');
  const local = [[a.street, a.street_number].filter(Boolean).join(', '), a.complement, a.district].filter(Boolean).join(' - ');
  const code = a.postal_code && (a.country === 'BR' ? `CEP ${a.postal_code}` : a.postal_code);
  return [[local, place].filter(Boolean).join(', '), code, a.country === 'BR' ? null : findCountry(a.country)?.name].filter(Boolean).join(' - ');
}

export function validateAddress(input: Partial<AddressParts>): { ok: true; data: AddressParts } | { ok: false; error: string } {
  const country = input.country || 'BR';
  if (!findCountry(country)) return { ok: false, error: 'Escolha o país.' };
  const national = country === 'BR';
  let postal_code = clean(input.postal_code, 20);
  if (postal_code && national) {
    if (digitCount(postal_code) !== 8) return { ok: false, error: 'CEP deve ter 8 dígitos.' };
    postal_code = maskCep(postal_code);
  }
  const state = clean(input.state, 60);
  if (state && national && !isState(state)) return { ok: false, error: 'Escolha o estado.' };
  return {
    ok: true,
    data: {
      country,
      postal_code,
      street: clean(input.street, 300),
      street_number: clean(input.street_number, 20),
      complement: clean(input.complement, 100),
      district: clean(input.district, 100),
      city: clean(input.city, 100),
      state,
    },
  };
}

/** `savedDocument`: documento que já estava gravado; cadastro antigo com dígito errado não trava as outras alterações. */
export function validateCustomerInput(
  input: CustomerInput,
  savedDocument?: string | null
): { ok: true; data: CustomerData } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const name = clean(input.name, 150);
  if (!name) return fail('Informe o nome do cliente.');

  const address = validateAddress(input);
  if (!address.ok) return address;
  const parts = address.data;
  const national = parts.country === 'BR';

  let document = clean(input.document, 30);
  const person_type: PersonType = input.person_type ?? (document && cleanCnpj(document).length === 14 ? 'juridica' : 'fisica');
  if (document && national && document !== savedDocument) {
    if (person_type === 'fisica') {
      if (digitCount(document) !== 11) return fail('CPF deve ter 11 dígitos.');
      if (!isValidCpf(document)) return fail('CPF inválido. Confira os números.');
      document = maskCpf(cleanCpf(document));
    } else {
      if (document.replace(/[^a-z0-9]/gi, '').length !== 14) return fail('CNPJ deve ter 14 caracteres.');
      if (!isValidCnpj(document)) return fail('CNPJ inválido. Confira os números.');
      document = maskCnpj(document);
    }
  }

  const email = clean(input.email, 160);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('E-mail inválido.');
  const phone = clean(input.phone, 30);
  if (phone && digitCount(phone) < 8) return fail('Telefone incompleto.');
  const extra_phones: ExtraPhone[] = [];
  for (const extra of input.extra_phones ?? []) {
    const number = clean(extra.phone, 30);
    const contact = clean(extra.contact, 80);
    if (!number && !contact) continue;
    if (!number || digitCount(number) < 8) return fail('Telefone secundário incompleto.');
    extra_phones.push({ phone: number, contact });
  }
  if (extra_phones.length > 10) return fail('Cadastre até 10 telefones secundários.');

  const city_code = national ? clean(input.city_code, 10) : null;
  if (city_code && !/^\d{7}$/.test(city_code)) return fail('O código do município tem 7 dígitos.');
  const state_registration_indicator = input.state_registration_indicator || null;
  if (state_registration_indicator && !REGISTRATION_INDICATORS.some((i) => i.value === state_registration_indicator)) return fail('Escolha o indicador de inscrição estadual.');
  const photo_path = input.photo_path || null;
  if (photo_path && !/^clientes\/[0-9a-f-]{36}\.jpg$/.test(photo_path)) return fail('Foto inválida.');

  return {
    ok: true,
    data: {
      person_type,
      is_active: input.is_active !== false,
      name,
      trade_name: clean(input.trade_name, 150),
      document,
      email,
      phone,
      extra_phones,
      ...parts,
      city_code,
      address: composeAddress(parts),
      state_registration_indicator,
      state_registration: clean(input.state_registration, 20),
      municipal_registration: clean(input.municipal_registration, 20),
      photo_path,
      notes: clean(input.notes, 1000),
    },
  };
}

export type CreateCustomerResult =
  | { ok: true; customer: CustomerRecord }
  | { ok: false; error: string; duplicate?: { id: string; name: string } };

/**
 * Cria cliente. Nome igual a um já cadastrado não é reaproveitado em silêncio:
 * devolve `duplicate` para a tela perguntar (a não ser que allowDuplicate).
 */
export async function createCustomer(
  supabase: SupabaseClient,
  userId: string,
  input: CustomerInput,
  options: { allowDuplicate?: boolean; provisional?: boolean } = {}
): Promise<CreateCustomerResult> {
  const valid = validateCustomerInput(input);
  if (!valid.ok) return valid;

  if (!options.allowDuplicate) {
    const { document } = valid.data;
    if (document) {
      // Cadastros antigos podem ter o documento gravado sem pontuação
      const { data: owner } = await supabase
        .from('customers').select('id, name').in('document', [document, document.replace(/[^A-Z0-9]/gi, '')]).limit(1).maybeSingle();
      if (owner) return { ok: false, error: `Este ${valid.data.person_type === 'fisica' ? 'CPF' : 'CNPJ'} já está no cadastro de ${owner.name}.`, duplicate: owner };
    }
    const { data: same } = await supabase.from('customers').select('id, name').ilike('name', valid.data.name).limit(5);
    const duplicate = (same ?? []).find((c) => normalizeName(c.name) === normalizeName(valid.data.name));
    if (duplicate) return { ok: false, error: `Já existe um cliente chamado ${duplicate.name}.`, duplicate };
  }

  const { data, error } = await supabase
    .from('customers')
    .insert({ user_id: userId, ...valid.data, is_provisional: !!options.provisional })
    .select(CUSTOMER_COLUMNS)
    .single<CustomerRecord>();
  if (error || !data) return { ok: false, error: 'Não consegui salvar o cliente. Tente de novo.' };

  await supabase.from('audit_log').insert({
    user_id: userId,
    entity_name: 'customers',
    entity_id: data.id,
    action_type: 'CREATE_CUSTOMER',
    source: 'MANUAL_WEB',
    payload_after: data,
  });
  return { ok: true, customer: data };
}

export async function updateCustomer(
  supabase: SupabaseClient,
  userId: string,
  customerId: string,
  input: CustomerInput,
  options: { confirmProvisional?: boolean } = {}
): Promise<{ ok: true; customer: CustomerRecord } | { ok: false; error: string }> {
  const { data: before } = await supabase
    .from('customers')
    .select(CUSTOMER_COLUMNS)
    .eq('id', customerId)
    .maybeSingle<CustomerRecord>();
  if (!before) return { ok: false, error: 'Cliente não encontrado.' };
  const valid = validateCustomerInput(input, before.document);
  if (!valid.ok) return valid;

  const { data, error } = await supabase
    .from('customers')
    .update(options.confirmProvisional ? { ...valid.data, is_provisional: false } : valid.data)
    .eq('id', customerId)
    .select(CUSTOMER_COLUMNS)
    .single<CustomerRecord>();
  if (error || !data) return { ok: false, error: 'Não consegui salvar as alterações.' };

  await supabase.from('audit_log').insert({
    user_id: userId,
    entity_name: 'customers',
    entity_id: customerId,
    action_type: options.confirmProvisional ? 'CONFIRM_PROVISIONAL_CUSTOMER' : 'UPDATE_CUSTOMER',
    source: 'MANUAL_WEB',
    payload_before: before,
    payload_after: data,
  });
  return { ok: true, customer: data };
}

/**
 * Vincula um cliente AVULSO a um cadastro existente: negócios, dívidas, empréstimos e
 * pagamentos passam para o cadastro e o avulso some. Valores não mudam (RPC merge_provisional_customer).
 */
export async function mergeProvisionalCustomer(
  supabase: SupabaseClient,
  sourceId: string,
  targetId: string
): Promise<{ ok: true; targetId: string } | { ok: false; error: string }> {
  if (!sourceId || !targetId || sourceId === targetId) return { ok: false, error: 'Escolha outro cliente para vincular.' };
  const { error } = await supabase.rpc('merge_provisional_customer', { p_payload: { source_id: sourceId, target_id: targetId } });
  if (error) {
    if (error.hint === 'NOT_PROVISIONAL') return { ok: false, error: 'Só cliente avulso pode ser vinculado.' };
    return { ok: false, error: 'Não consegui vincular. Nada foi alterado.' };
  }
  return { ok: true, targetId };
}
