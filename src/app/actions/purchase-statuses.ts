// Status do pedido (Configurações).
'use server';

import { revalidatePath } from 'next/cache';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { savePurchaseStatus, setPurchaseStatusActive, type PurchaseStatusInput } from '@/lib/domain/purchase-statuses';

const denied = { ok: false as const, error: NOT_AUTHENTICATED };

export async function savePurchaseStatusAction(input: PurchaseStatusInput, code?: string) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await savePurchaseStatus(session.supabase, input, code);
  if (res.ok) revalidatePath('/app', 'layout');
  return res;
}

export async function setPurchaseStatusActiveAction(code: string, active: boolean) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await setPurchaseStatusActive(session.supabase, code, active);
  if (res.ok) revalidatePath('/app', 'layout');
  return res;
}
