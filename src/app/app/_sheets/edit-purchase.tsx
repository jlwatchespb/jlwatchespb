import PurchasePage from './purchase';
import { DialogHeader } from '@/components/ui/responsive-dialog';
import { requireSession } from '@/lib/auth/session';
import { getPurchase, isPurchaseEditable, listPurchases } from '@/lib/domain/purchases';
import { listItemTypes } from '@/lib/domain/item-types';
import { todayISO } from '@/lib/domain/loan-plan';
import { PurchaseForm } from '@/components/app/purchase-form';
import { purchaseSuggestions } from '../compras/suggestions';

export default async function EditPurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireSession();
  const [purchase, recent, types] = await Promise.all([getPurchase(supabase, id), listPurchases(supabase, 20), listItemTypes(supabase)]);
  if (!purchase) return null;
  if (!isPurchaseEditable(purchase)) return PurchasePage({ params });
  return (
    <div>
      <DialogHeader title={`Editar pedido ${purchase.number}`} />
      <PurchaseForm id={id} number={purchase.number} initial={purchase} types={types} suggestions={purchaseSuggestions(recent)} today={todayISO()} />
    </div>
  );
}
