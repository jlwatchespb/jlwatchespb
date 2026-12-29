// Fornecedores (Configurações).
'use server';

import { revalidatePath } from 'next/cache';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { saveSupplier, setSupplierActive, type SupplierInput } from '@/lib/domain/suppliers';

const denied = { ok: false as const, error: NOT_AUTHENTICATED };

export async function saveSupplierAction(input: SupplierInput, id?: string) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await saveSupplier(session.supabase, input, id);
  if (res.ok) revalidatePath('/app', 'layout');
  return res;
}

export async function setSupplierActiveAction(id: string, active: boolean) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await setSupplierActive(session.supabase, id, active);
  if (res.ok) revalidatePath('/app', 'layout');
  return res;
}
