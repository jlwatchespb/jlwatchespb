import type { Metadata } from 'next';
import Link from 'next/link';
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
        action={<ButtonLink href="/app/compras/nova" size="sm"><Plus className="h-5 w-5" aria-hidden /> Nova</ButtonLink>}
      />
      {purchases.length === 0 ? (
        <EmptyState title="Nenhuma compra ainda." text="Registre um pedido de importação com todas as mercadorias dele, de qualquer país. Quando chegar, você dá entrada no estoque com os custos já calculados.">
          <ButtonLink href="/app/compras/nova">Registrar compra</ButtonLink>
        </EmptyState>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {purchases.map((p) => {
            const view = purchaseStatusView(p.status);
            const late = !p.stockedAt && !['cancelada', 'concluida'].includes(p.status) && !!p.expectedOn && p.expectedOn < today;
            return (
              <li key={p.id}>
                <Link href={`/app/compras/${p.id}`} className="block h-full rounded-2xl border border-white/10 bg-slate-900/70 p-4 hover:border-white/20">
                  <span className="flex items-start justify-between gap-3">
                    <span className="min-w-0">
                      <span className="block text-lg font-semibold text-white">Pedido {p.number}</span>
                      <span className="block truncate text-sm text-slate-400">{[formatDate(p.orderedOn), p.originCountry, p.origin].filter(Boolean).join(' · ')}</span>
                    </span>
                    <Badge tone={view.tone}>{p.stockedAt ? 'No estoque' : view.label}</Badge>
                  </span>
                  <span className="mt-3 block truncate text-base text-slate-200">{p.items.map(purchaseItemName).join(', ')}</span>
                  <span className="mt-2 flex items-baseline justify-between gap-3">
                    <span className={`text-sm ${late ? 'text-rose-300' : 'text-slate-400'}`}>
                      {p.stockedAt || p.status === 'concluida' ? `Recebido em ${formatDate(p.receivedOn)}` : p.expectedOn ? `${late ? 'Atrasado: previsto' : 'Previsto'} para ${formatDate(p.expectedOn)}` : 'Sem previsão'}
                    </span>
                    <span className="tabular shrink-0 text-base font-semibold text-white">{p.totals.units} un. · {formatBRL(p.totals.cost)}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
