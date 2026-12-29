import { DialogHeader } from '@/components/ui/responsive-dialog';
import { requireSession } from '@/lib/auth/session';
import { listCustomerOptions } from '@/lib/domain/app-data';
import { todayISO } from '@/lib/domain/loan-plan';
import { LoanForm } from '@/components/app/loan-form';

export default async function NewLoanPage({ searchParams }: { searchParams: Promise<{ cliente?: string }> }) {
  const { supabase } = await requireSession();
  const [{ cliente }, customers] = await Promise.all([searchParams, listCustomerOptions(supabase)]);
  return (
    <div>
      <DialogHeader title="Emprestar dinheiro" />
      <LoanForm customers={customers} today={todayISO()} initialCustomerId={cliente} />
    </div>
  );
}
