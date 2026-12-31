import type { Metadata } from 'next';
import { Records, RecordLink, Cell } from '@/components/ui/records';
import { ExpandableRow } from '@/components/ui/expandable-row';
import { PurchaseActions, PurchaseStatusButton } from '@/components/app/purchase-panel';
import { listPurchaseStatuses } from '@/lib/domain/purchase-statuses';
import { Plus } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { isPurchaseEditable, lineCost, listPurchases, purchaseItemName, type Purchase, purchaseTotals } from '@/lib/domain/purchases';
import { todayISO } from '@/lib/domain/loan-plan';
import { toCents, toReais } from '@/lib/finance/money';
import { formatBRL, formatDate } from '@/lib/format';
import { Badge, EmptyState, PageHeader } from '@/components/ui/layout';
import { ButtonLink } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Compras' };

const COLUMNS = ['Pedido', 'Data', 'Origem', 'Unidades', 'Custo total', 'Entrega', 'Status', 'Ações'];

function PurchaseGoods({ purchase }: { purchase: Purchase }) {
  return (
    <ul aria-label={`Mercadorias do pedido ${purchase.number}`} className="divide-y divide-white/10">
      {purchase.items.map((item) => {
        const cost = lineCost(item, purchase.exchangeRate);
        const values = [
          ['Quantidade', item.quantity],
          ['Custo de cada', formatBRL(cost.total)],
          ['Custo total', formatBRL(toReais(toCents(cost.total) * item.quantity))],
          ['Venda de cada', item.targetSalePrice === null ? '—' : formatBRL(item.targetSalePrice)],
        ];
        return (
          <li key={item.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3">
            <div className="min-w-0 flex-[1_1_14rem]">
              <p className="font-semibold text-white">{purchaseItemName(item)}</p>
              <small>{[item.typeName, item.color].filter(Boolean).join(' · ')}</small>
            </div>
            <dl className="grid flex-[2_1_17rem] grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
              {values.map(([name, value]) => (
                <div key={name}>
                  <dt className="text-[0.8125rem] text-slate-400">{name}</dt>
                  <dd className="tabular text-white">{value}</dd>
                </div>
              ))}
            </dl>
          </li>
        );
      })}
    </ul>
  );
}

export default async function PurchasesPage() {
  const { supabase } = await requireSession();
  const [orders, statuses] = await Promise.all([listPurchases(supabase), listPurchaseStatuses(supabase)]);
  const purchases = orders.map((p) => ({ ...p, totals: purchaseTotals(p.items, p.exchangeRate) }));
  const open = purchases.filter((p) => !p.stockedAt && p.stage !== 'cancelado');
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
        <Records label="Lista de compras" columns={COLUMNS}>
          {purchases.map((p) => {
            const late = !p.stockedAt && p.stage === 'aberto' && !!p.expectedOn && p.expectedOn < today;
            return (
              <ExpandableRow
                key={p.id}
                label="Pedido"
                title={
                  <>
                    <RecordLink href={`/app/compras/${p.id}`}>Pedido {p.number}</RecordLink>
                    <small className="line-clamp-1">{p.items.map(purchaseItemName).join(', ')}</small>
                  </>
                }
                toggleLabel={`Mercadorias do pedido ${p.number}`}
                columns={COLUMNS.length}
                details={<PurchaseGoods purchase={p} />}
              >
                <Cell label="Data">{formatDate(p.orderedOn)}</Cell>
                <Cell label="Origem">{[p.originCountry, p.origin].filter(Boolean).join(' · ')}</Cell>
                <Cell label="Unidades">{p.totals.units}</Cell>
                <Cell label="Custo total">{formatBRL(p.totals.cost)}</Cell>
                <Cell label="Entrega">
                  <span className={late ? 'text-rose-300' : ''}>
                    {p.stockedAt || p.stage === 'recebido'
                      ? `Recebido em ${formatDate(p.receivedOn)}`
                      : p.expectedOn
                        ? `${late ? 'Atrasado' : 'Previsto'} · ${formatDate(p.expectedOn)}`
                        : 'Sem previsão'}
                  </span>
                </Cell>
                <Cell label="Status">
                  {p.stockedAt ? <Badge tone="emerald">No estoque</Badge> : (
                    <PurchaseStatusButton id={p.id} number={p.number} status={p.status} statuses={statuses} />
                  )}
                </Cell>
                <Cell label="Ações">
                  <PurchaseActions
                    id={p.id}
                    number={p.number}
                    cost={p.totals.cost}
                    editable={isPurchaseEditable(p)}
                    stocked={!!p.stockedAt}
                    stock={!p.stockedAt && p.stage === 'recebido' ? {
                      units: p.totals.units,
                      withoutTax: p.items.filter((i) => i.importTax === 0).reduce((acc, i) => acc + i.quantity, 0),
                      national: p.currency === 'BRL',
                    } : undefined}
                  />
                </Cell>
              </ExpandableRow>
            );
          })}
        </Records>
      )}
    </div>
  );
}
