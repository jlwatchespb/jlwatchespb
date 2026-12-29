// Ações das telas de Compras (importações).
'use server';

import { revalidatePath } from 'next/cache';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { listPurchaseProducts, type PurchaseProduct } from '@/lib/domain/app-data';
import { savePurchase, setPurchaseStatus, stockPurchase, type PurchaseInput, type PurchaseStatus } from '@/lib/domain/purchases';

const denied = { ok: false as const, error: NOT_AUTHENTICATED };

export async function savePurchaseAction(input: PurchaseInput, id?: string) {
  const session = await actionSession();
  if (!session) return denied;
  const res = await savePurchase(session.supabase, input, id);
  if (res.ok) revalidatePath('/app/compras', 'layout');
  return res;
}

/** Mercadorias que podem entrar no pedido; `id` é o pedido que está sendo editado. */
export async function listPurchaseProductsAction(id?: string): Promise<{ ok: true; products: PurchaseProduct[] } | { ok: false; error: string }> {
  const session = await actionSession();
  if (!session) return denied;
  try {
    return { ok: true, products: await listPurchaseProducts(session.supabase, id) };
  } catch {
    return { ok: false, error: 'Não consegui abrir a lista de mercadorias. Tente de novo.' };
  }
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
