import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { listPurchases } from '@/lib/domain/purchases';
import { listItemTypes } from '@/lib/domain/item-types';
import { todayISO } from '@/lib/domain/loan-plan';
import { PurchaseForm } from '@/components/app/purchase-form';
import { PageHeader } from '@/components/ui/layout';
import { purchaseSuggestions } from '../suggestions';

export const metadata: Metadata = { title: 'Nova compra' };

export default async function NewPurchasePage() {
  const { supabase } = await requireSession();
  const [recent, types] = await Promise.all([listPurchases(supabase, 20), listItemTypes(supabase)]);
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Nova compra" back="/app/compras" />
      <PurchaseForm types={types} suggestions={purchaseSuggestions(recent)} today={todayISO()} />
    </div>
  );
}
