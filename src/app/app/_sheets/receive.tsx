import { DialogHeader } from '@/components/ui/responsive-dialog';
import { requireSession } from '@/lib/auth/session';
import { listCustomerOptions, listOpenDebts } from '@/lib/domain/app-data';
import { todayISO } from '@/lib/domain/loan-plan';
import { ReceiveFlow } from '@/components/app/receive-flow';

export default async function ReceivePage({ searchParams }: { searchParams: Promise<{ cliente?: string; divida?: string }> }) {
  const { supabase } = await requireSession();
  const [{ cliente, divida }, customers] = await Promise.all([searchParams, listCustomerOptions(supabase)]);
  const customer = cliente ? (customers.find((c) => c.id === cliente) ?? null) : null;
  const debts = customer ? await listOpenDebts(supabase, customer.id) : [];

  return (
    <div>
      <DialogHeader title="Receber pagamento" />
      {/* key: trocar de cliente reinicia o fluxo */}
      <ReceiveFlow
        key={`${customer?.id ?? 'none'}:${divida ?? ''}`}
        customers={customers}
        customer={customer ? { id: customer.id, name: customer.name } : null}
        debts={debts}
        initialDebtId={divida}
        today={todayISO()}
      />
    </div>
  );
}
