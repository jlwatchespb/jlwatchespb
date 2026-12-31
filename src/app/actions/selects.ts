// Listas dos seletores (cliente, fornecedor, usuário). Lidas ao abrir a janela, para já trazer o que acabou de ser cadastrado.
'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { listCustomerOptions, listUserOptions } from '@/lib/domain/app-data';
import { listSupplierOptions } from '@/lib/domain/suppliers';

async function list<T>(read: (db: SupabaseClient) => Promise<T[]>): Promise<{ ok: true; records: T[] } | { ok: false; error: string }> {
  const session = await actionSession();
  if (!session) return { ok: false, error: NOT_AUTHENTICATED };
  try {
    return { ok: true, records: await read(session.supabase) };
  } catch {
    return { ok: false, error: 'Não consegui abrir a lista. Tente de novo.' };
  }
}

export async function selectCustomersAction() {
  return list(listCustomerOptions);
}
export async function selectSuppliersAction() {
  return list(listSupplierOptions);
}
export async function selectUsersAction() {
  return list(listUserOptions);
}
