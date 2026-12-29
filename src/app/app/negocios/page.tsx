import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { listDeals } from '@/lib/domain/app-data';
import { DealsList } from '@/components/app/deals-list';
import { EmptyState, PageHeader } from '@/components/ui/layout';
import { ButtonLink } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Negócios' };

export default async function DealsPage() {
  const { supabase } = await requireSession();
  const deals = await listDeals(supabase);
  return (
    <div>
      <PageHeader title="Negócios" back="/app" />
      {deals.length === 0 ? (
        <EmptyState title="Nenhum negócio ainda." text="Registre uma venda ou troca.">
          <ButtonLink href="/app/vendas/nova">Nova venda</ButtonLink>
          <ButtonLink href="/app/trocas/nova" variant="secondary">
            Nova troca
          </ButtonLink>
        </EmptyState>
      ) : (
        <DealsList deals={deals} />
      )}
    </div>
  );
}
