import type { Metadata } from 'next';
import { Records, RecordLink, Cell } from '@/components/ui/records';
import { Plus } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { listPurchases, purchaseItemName, purchaseStatusView, purchaseTotals } from '@/lib/domain/purchases';
import { todayISO } from '@/lib/domain/loan-plan';
import { formatBRL, formatDate } from '@/lib/format';
import { Badge, EmptyState, PageHeader } from '@/components/ui/layout';
import { ButtonLink } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Compras' };

export default async function PurchasesPage() {
  const { supabase } = await requireSession();
  const purchases = (await listPurchases(supabase)).map((p) => ({ ...p, totals: purchaseTotals(p.items, p.exchangeRate) }));
  const open = purchases.filter((p) => !p.stockedAt && p.status !== 'cancelada');
  const today = todayISO();

  return (
    <div>
      <PageHeader
        title="Compras"
        back="/app"
        subtitle={open.length > 0 ? `${open.length} em andamento · ${formatBRL(open.reduce((acc, p) => acc + p.totals.cost, 0))}` : undefined}
        action={
          <ButtonLink href="/app/compras/nova" size="sm">
            <Plus className="h-5 w-5" aria-hidden /> Nova
          </ButtonLink>
        }
      />
      {purchases.length === 0 ? (
        <EmptyState
          title="Nenhuma compra ainda."
          text="Registre um pedido de importação com todas as mercadorias dele, de qualquer país. Quando chegar, você dá entrada no estoque com os custos já calculados."
        >
          <ButtonLink href="/app/compras/nova">Registrar compra</ButtonLink>
        </EmptyState>
      ) : (
        <Records label="Lista de compras" columns={['Pedido', 'Data', 'Origem', 'Unidades', 'Custo total', 'Entrega', 'Situação']}>
          {purchases.map((p) => {
            const view = purchaseStatusView(p.status);
            const late = !p.stockedAt && !['cancelada', 'concluida'].includes(p.status) && !!p.expectedOn && p.expectedOn < today;
            return (
              <tr key={p.id}>
                <Cell label="Pedido">
                  <RecordLink href={`/app/compras/${p.id}`}>Pedido {p.number}</RecordLink>
                  <small className="line-clamp-1">{p.items.map(purchaseItemName).join(', ')}</small>
                </Cell>
                <Cell label="Data">{formatDate(p.orderedOn)}</Cell>
                <Cell label="Origem">{[p.originCountry, p.origin].filter(Boolean).join(' · ')}</Cell>
                <Cell label="Unidades">{p.totals.units}</Cell>
                <Cell label="Custo total">{formatBRL(p.totals.cost)}</Cell>
                <Cell label="Entrega">
                  <span className={late ? 'text-rose-300' : ''}>
                    {p.stockedAt || p.status === 'concluida'
                      ? `Recebido em ${formatDate(p.receivedOn)}`
                      : p.expectedOn
                        ? `${late ? 'Atrasado' : 'Previsto'} · ${formatDate(p.expectedOn)}`
                        : 'Sem previsão'}
                  </span>
                </Cell>
                <Cell label="Situação">
                  <Badge tone={view.tone}>{p.stockedAt ? 'No estoque' : view.label}</Badge>
                </Cell>
              </tr>
            );
          })}
        </Records>
      )}
    </div>
  );
}
