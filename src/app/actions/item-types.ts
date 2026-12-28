// Tipos de mercadoria (Configurações).
'use server';

import { revalidatePath } from 'next/cache';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { saveItemType, setItemTypeActive, type ItemTypeField } from '@/lib/domain/item-types';

const denied = { ok: false as const, error: NOT_AUTHENTICATED };

export async function saveItemTypeAction(input: { name: string; fields: ItemTypeField[] }, code?: string) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await saveItemType(session.supabase, input, code);
  if (res.ok) revalidatePath('/app', 'layout');
  return res;
}

export async function setItemTypeActiveAction(code: string, active: boolean) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await setItemTypeActive(session.supabase, code, active);
  if (res.ok) revalidatePath('/app', 'layout');
  return res;
}
