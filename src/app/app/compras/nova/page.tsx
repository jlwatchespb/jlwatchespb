import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { listPurchases } from '@/lib/domain/purchases';
import { todayISO } from '@/lib/domain/loan-plan';
import { PurchaseForm } from '@/components/app/purchase-form';
import { PageHeader } from '@/components/ui/layout';
import { purchaseSuggestions } from '../suggestions';

export const metadata: Metadata = { title: 'Nova compra' };

export default async function NewPurchasePage() {
  const { supabase } = await requireSession();
  const recent = await listPurchases(supabase, 20);
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Nova compra" back="/app/compras" />
      <PurchaseForm suggestions={purchaseSuggestions(recent)} today={todayISO()} />
    </div>
  );
}
