import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Pencil } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { getPurchase, isPurchaseEditable, lineCost, purchaseStatusView, purchaseTotals, splitByPayers } from '@/lib/domain/purchases';
import { formatBRL, formatDate, formatYen } from '@/lib/format';
import { PurchasePanel } from '@/components/app/purchase-panel';
import { Alert, Badge, Card, PageHeader, Row, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Compra' };

export default async function PurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireSession();
  const purchase = await getPurchase(supabase, id);
  if (!purchase) notFound();
  const totals = purchaseTotals(purchase.items, purchase.exchangeRate);
  const view = purchaseStatusView(purchase.status);
  const rate = purchase.exchangeRate.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 6 });

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title={`Pedido ${purchase.number}`}
        back="/app/compras"
        subtitle={<Badge tone={view.tone}>{purchase.stockedAt ? 'No estoque' : view.label}</Badge>}
        action={isPurchaseEditable(purchase) ? (
          <Link href={`/app/compras/${id}/editar`} aria-label="Editar pedido" className="inline-flex h-11 w-11 items-center justify-center rounded-full text-slate-300 hover:bg-white/5">
            <Pencil className="h-5 w-5" aria-hidden />
          </Link>
        ) : null}
      />

      {purchase.stockedAt ? (
        <Alert tone="success">Entrada no estoque feita. Cada relógio já está lá com o custo completo.</Alert>
      ) : (
        <PurchasePanel
          id={id} status={purchase.status} units={totals.units} cost={totals.cost}
          withoutTax={purchase.items.filter((i) => i.importTax === 0).reduce((acc, i) => acc + i.quantity, 0)}
        />
      )}

      <SectionTitle>Resumo</SectionTitle>
      <Card>
        <Row label={totals.units === 1 ? 'Custo de 1 relógio' : `Custo de ${totals.units} relógios`} value={formatBRL(totals.cost)} strong />
        {totals.sale > 0 ? <Row label="Venda prevista" value={formatBRL(totals.sale)} /> : null}
        {totals.sale > 0 ? <Row label="Lucro previsto" value={formatBRL(totals.profit)} tone={totals.profit < 0 ? 'rose' : 'emerald'} /> : null}
        {totals.sale > 0 && totals.unpriced > 0 ? <p className="text-sm text-slate-400">{totals.unpriced} sem valor de venda, fora da previsão.</p> : null}
        {totals.payers.map((p) => <Row key={p.name} label={`${p.name} pagou`} value={formatBRL(p.amount)} />)}
      </Card>

      <SectionTitle>Pedido</SectionTitle>
      <Card>
        <Row label="Data" value={formatDate(purchase.orderedOn)} />
        {purchase.origin ? <Row label="Origem" value={purchase.origin} /> : null}
        {purchase.shippingMethod ? <Row label="Método de envio" value={purchase.shippingMethod} /> : null}
        <Row label="Cotação do iene" value={`R$ ${rate}`} />
        {purchase.expectedOn ? <Row label="Previsão de entrega" value={formatDate(purchase.expectedOn)} /> : null}
        {purchase.receivedOn ? <Row label="Recebido em" value={formatDate(purchase.receivedOn)} /> : null}
        {purchase.notes ? <p className="mt-2 whitespace-pre-line text-base text-slate-300">{purchase.notes}</p> : null}
      </Card>

      <SectionTitle>Relógios</SectionTitle>
      <div className="space-y-3">
        {purchase.items.map((item) => {
          const cost = lineCost(item, purchase.exchangeRate);
          return (
            <Card key={item.id}>
              <h3 className="text-lg font-semibold text-white">{item.brand} {item.model}</h3>
              <p className="mb-2 text-sm text-slate-400">{[item.color, item.quantity > 1 ? `${item.quantity} unidades (valores de cada uma)` : null].filter(Boolean).join(' · ')}</p>
              <Row label={`Relógio (${formatYen(item.watchYen)})`} value={formatBRL(cost.watch)} />
              <Row label={`Taxa de serviço (${item.servicePercent !== null ? `${item.servicePercent.toLocaleString('pt-BR')}%, ` : ''}${formatYen(item.serviceYen)})`} value={formatBRL(cost.service)} />
              <Row label={`Frete (${formatYen(item.freightYen)})`} value={formatBRL(cost.freight)} />
              <Row label="Sem imposto" value={formatBRL(cost.withoutTax)} />
              <Row label="Taxa de importação" value={formatBRL(cost.importTax)} />
              <Row label="Custo total" value={formatBRL(cost.total)} strong />
              {item.targetSalePrice !== null ? <Row label="Valor de venda" value={formatBRL(item.targetSalePrice)} /> : null}
              {cost.profit !== null ? <Row label="Lucro previsto" value={formatBRL(cost.profit)} tone={cost.profit < 0 ? 'rose' : 'emerald'} /> : null}
              {item.declaredYen !== null ? <Row label="Valor declarado" value={formatYen(item.declaredYen)} /> : null}
              {splitByPayers(cost.total, item.payers).map((p, i) => <Row key={i} label={`${p.name} pagou ${p.percent.toLocaleString('pt-BR')}%`} value={formatBRL(p.amount)} />)}
              {item.stockItems.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                  {item.stockItems.map((s, i) => (
                    <Link key={s.id} href={`/app/estoque/${s.id}`} className="inline-flex min-h-11 items-center rounded-xl bg-white/6 px-3 text-base text-white hover:bg-white/10">
                      Ver no estoque{item.stockItems.length > 1 ? ` (${i + 1})` : ''}
                    </Link>
                  ))}
                </div>
              ) : null}
            </Card>
          );
        })}
      </div>
    </div>
  );
}
