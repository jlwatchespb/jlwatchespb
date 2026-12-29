import type { Metadata } from 'next';
import { Plane, Plus } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { listStock } from '@/lib/domain/app-data';
import { formatBRL } from '@/lib/format';
import { StockList } from '@/components/app/stock-list';
import { EmptyState, PageHeader } from '@/components/ui/layout';
import { ButtonLink } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Estoque' };

export default async function StockPage({ searchParams }: { searchParams: Promise<{ filtro?: string }> }) {
  const { supabase } = await requireSession();
  const [{ filtro }, items] = await Promise.all([searchParams, listStock(supabase)]);
  const inStock = items.filter((i) => ['disponivel', 'reservado', 'em_preparacao'].includes(i.status));
  const totalCost = inStock.reduce((acc, i) => acc + i.totalCost, 0);

  return (
    <div>
      <PageHeader
        title="Estoque"
        back="/app"
        subtitle={items.length > 0 ? `${inStock.length} em estoque · ${formatBRL(totalCost)} em mercadoria` : undefined}
        action={
          <div className="flex gap-2">
            <ButtonLink href="/app/compras" size="sm" variant="secondary" className="hidden sm:inline-flex">
              <Plane className="h-5 w-5" aria-hidden /> Compras
            </ButtonLink>
            <ButtonLink href="/app/estoque/novo" size="sm" aria-label="Nova mercadoria">
              <Plus className="h-5 w-5" aria-hidden /> Nova<span className="hidden sm:inline">mercadoria</span>
            </ButtonLink>
          </div>
        }
      />
      {items.length === 0 ? (
        <EmptyState title="Nenhuma mercadoria ainda." text="Cadastre sua primeira mercadoria.">
          <ButtonLink href="/app/estoque/novo">Cadastrar</ButtonLink>
        </EmptyState>
      ) : (
        <StockList items={items} initialFilter={filtro === 'revisar' || filtro === 'reservados' || filtro === 'vendidos' || filtro === 'todos' ? filtro : 'disponiveis'} />
      )}
    </div>
  );
}
