import type { Metadata } from 'next';
import { Plus } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { listDeals } from '@/lib/domain/app-data';
import { DealsList } from '@/components/app/deals-list';
import { EmptyState, PageHeader } from '@/components/ui/layout';
import { ButtonLink } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Vendas' };

export default async function SalesPage() {
  const { supabase } = await requireSession();
  const deals = await listDeals(supabase);
  return (
    <div>
      <PageHeader
        title="Vendas"
        back="/app"
        action={
          <ButtonLink href="/app/vendas/nova" size="sm">
            <Plus className="size-5" aria-hidden /> Nova venda
          </ButtonLink>
        }
      />
      {deals.length === 0 ? (
        <EmptyState title="Nenhuma venda ainda." text="Registre uma venda ou troca.">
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
