// Ações das telas de Compras (importações).
'use server';

import { revalidatePath } from 'next/cache';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { savePurchase, setPurchaseStatus, stockPurchase, type PurchaseInput, type PurchaseStatus } from '@/lib/domain/purchases';

const denied = { ok: false as const, error: NOT_AUTHENTICATED };

export async function savePurchaseAction(input: PurchaseInput, id?: string) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await savePurchase(session.supabase, input, id);
  if (res.ok) revalidatePath('/app/compras', 'layout');
  return res;
}

export async function setPurchaseStatusAction(id: string, status: PurchaseStatus) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await setPurchaseStatus(session.supabase, id, status);
  if (res.ok) revalidatePath('/app/compras', 'layout');
  return res;
}

export async function stockPurchaseAction(id: string) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await stockPurchase(session.supabase, id);
  if (res.ok) revalidatePath('/app', 'layout');
  return res;
}
