import { DialogHeader } from '@/components/ui/responsive-dialog';
import { requireSession } from '@/lib/auth/session';
import { listAvailableItemOptions, listCustomerOptions } from '@/lib/domain/app-data';
import { todayISO } from '@/lib/domain/loan-plan';
import { SaleWizard } from '@/components/app/sale-wizard';

export default async function NewSalePage({ searchParams }: { searchParams: Promise<{ cliente?: string; item?: string }> }) {
  const { supabase } = await requireSession();
  const [{ cliente, item }, customers, items] = await Promise.all([searchParams, listCustomerOptions(supabase), listAvailableItemOptions(supabase)]);

  return (
    <div>
      <DialogHeader title="Nova venda" />
      <SaleWizard customers={customers} items={items} today={todayISO()} initialCustomerId={cliente} initialItemId={item} />
    </div>
  );
}
