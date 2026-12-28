import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { requireSession } from '@/lib/auth/session';
import { getPurchase, isPurchaseEditable, listPurchases } from '@/lib/domain/purchases';
import { listItemTypes } from '@/lib/domain/item-types';
import { todayISO } from '@/lib/domain/loan-plan';
import { PurchaseForm } from '@/components/app/purchase-form';
import { PageHeader } from '@/components/ui/layout';
import { purchaseSuggestions } from '../../suggestions';

export const metadata: Metadata = { title: 'Editar compra' };

export default async function EditPurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireSession();
  const [purchase, recent, types] = await Promise.all([getPurchase(supabase, id), listPurchases(supabase, 20), listItemTypes(supabase)]);
  if (!purchase) notFound();
  if (!isPurchaseEditable(purchase)) redirect(`/app/compras/${id}`);
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title={`Editar pedido ${purchase.number}`} back={`/app/compras/${id}`} />
      <PurchaseForm id={id} number={purchase.number} initial={purchase} types={types} suggestions={purchaseSuggestions(recent)} today={todayISO()} />
    </div>
  );
}
