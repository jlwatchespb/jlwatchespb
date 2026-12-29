import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { listPurchaseStatuses } from '@/lib/domain/purchase-statuses';
import { PurchaseStatusCard } from '@/components/app/purchase-statuses-panel';
import { ButtonLink } from '@/components/ui/button';
import { PageHeader, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Status do pedido' };

export default async function PurchaseStatusesPage() {
  const { supabase } = await requireSession();
  const statuses = await listPurchaseStatuses(supabase);
  const first = statuses.find((s) => s.active);
  return (
    <div>
      <PageHeader title="Status do pedido" action={<ButtonLink href="/app/configuracoes/status/novo" size="sm">Novo status</ButtonLink>} back="/app/configuracoes" />
      <SectionTitle>Status cadastrados</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{statuses.map((s) => <PurchaseStatusCard key={s.code} status={s} first={s === first} />)}</div>
    </div>
  );
}
