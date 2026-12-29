import { DialogHeader } from '@/components/ui/responsive-dialog';
import { requireSession } from '@/lib/auth/session';
import { listAvailableItemOptions, listCustomerOptions } from '@/lib/domain/app-data';
import { listItemTypes } from '@/lib/domain/item-types';
import { todayISO } from '@/lib/domain/loan-plan';
import { TradeWizard } from '@/components/app/trade-wizard';

export default async function NewTradePage({ searchParams }: { searchParams: Promise<{ cliente?: string }> }) {
  const { supabase } = await requireSession();
  const [{ cliente }, customers, items, types] = await Promise.all([
    searchParams,
    listCustomerOptions(supabase),
    listAvailableItemOptions(supabase),
    listItemTypes(supabase),
  ]);
  return (
    <div>
      <DialogHeader title="Nova troca" />
      <TradeWizard customers={customers} items={items} types={types} today={todayISO()} initialCustomerId={cliente} />
    </div>
  );
}
