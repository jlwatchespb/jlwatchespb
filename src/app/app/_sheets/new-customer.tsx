import { DialogHeader } from '@/components/ui/responsive-dialog';
import { CustomerForm } from '@/components/app/customer-form';
import { safeNextPath } from '@/lib/auth/redirects';
import { requireSession } from '@/lib/auth/session';

export default async function NewCustomerPage({ searchParams }: { searchParams: Promise<{ voltar?: string }> }) {
  const [{ voltar }] = await Promise.all([searchParams, requireSession()]);
  const returnTo = voltar ? safeNextPath(voltar, '') || undefined : undefined;
  return (
    <div>
      <DialogHeader title="Novo cliente" />
      <CustomerForm returnTo={returnTo} />
    </div>
  );
}
