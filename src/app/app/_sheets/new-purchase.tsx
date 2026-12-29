import { DialogHeader } from '@/components/ui/responsive-dialog';
import { requireSession } from '@/lib/auth/session';
import { listPurchases } from '@/lib/domain/purchases';
import { listItemTypes } from '@/lib/domain/item-types';
import { listSuppliers } from '@/lib/domain/suppliers';
import { todayISO } from '@/lib/domain/loan-plan';
import { PurchaseForm } from '@/components/app/purchase-form';
import { purchaseSuggestions } from '../compras/suggestions';

export default async function NewPurchasePage() {
  const { supabase } = await requireSession();
  const [recent, types, suppliers] = await Promise.all([listPurchases(supabase, 20), listItemTypes(supabase), listSuppliers(supabase)]);
  return (
    <div>
      <DialogHeader title="Nova compra" />
      <PurchaseForm types={types} suppliers={suppliers} suggestions={purchaseSuggestions(recent)} today={todayISO()} />
    </div>
  );
}
