import { DialogHeader } from '@/components/ui/responsive-dialog';
import Link from 'next/link';
import { requireSession } from '@/lib/auth/session';
import {
  getPurchase,
  isPurchaseEditable,
  lineCost,
  listPurchases,
  purchaseItemName,
  purchaseTotals,
  splitByPayers,
} from '@/lib/domain/purchases';
import { listItemTypes } from '@/lib/domain/item-types';
import { listPurchaseStatuses } from '@/lib/domain/purchase-statuses';
import { listSuppliers } from '@/lib/domain/suppliers';
import { todayISO } from '@/lib/domain/loan-plan';
import { findCurrency, formatCurrency } from '@/lib/currencies';
import { formatBRL, formatDate } from '@/lib/format';
import { PurchaseForm } from '@/components/app/purchase-form';
import { PurchasePanel } from '@/components/app/purchase-panel';
import { Alert, Badge, Card, Row, SectionTitle } from '@/components/ui/layout';
import { purchaseSuggestions } from '../compras/suggestions';

/** Pedido em aberto já abre para edição, com o status no topo; no estoque ou cancelado, só leitura. */
export default async function PurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireSession();
  const [purchase, statuses] = await Promise.all([getPurchase(supabase, id), listPurchaseStatuses(supabase)]);
  if (!purchase) return null;
  const totals = purchaseTotals(purchase.items, purchase.exchangeRate);
  const currency = findCurrency(purchase.currency);
  const rate = purchase.exchangeRate.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 8 });
  const money = (value: number) => formatCurrency(value, purchase.currency);
  const foreign = purchase.currency !== 'BRL';
  const panel = {
    id,
    status: purchase.status,
    statuses,
    units: totals.units,
    cost: totals.cost,
    national: !foreign,
    withoutTax: purchase.items.filter((i) => i.importTax === 0).reduce((acc, i) => acc + i.quantity, 0),
  };
  /** Em real, o valor original e o convertido são o mesmo. */
  const inCurrency = (label: string, value: number) => (foreign ? `${label} (${money(value)})` : label);

  const header = (
    <DialogHeader
      title={`Pedido ${purchase.number}`}
      subtitle={purchase.stockedAt ? <Badge tone="emerald">No estoque</Badge> : <Badge color={purchase.statusColor}>{purchase.statusName}</Badge>}
    />
  );

  if (isPurchaseEditable(purchase)) {
    const [recent, types, suppliers] = await Promise.all([listPurchases(supabase, 20), listItemTypes(supabase), listSuppliers(supabase)]);
    return (
      <div>
        {header}
        <PurchaseForm panel={panel} number={purchase.number} initial={purchase} types={types} suppliers={suppliers} suggestions={purchaseSuggestions(recent)} today={todayISO()} />
      </div>
    );
  }

  return (
    <div>
      {header}

      {purchase.stockedAt ? (
        <Alert tone="success">Entrada no estoque feita. Cada mercadoria já está lá com o custo completo.</Alert>
      ) : (
        <PurchasePanel {...panel} />
      )}

      <SectionTitle>Resumo</SectionTitle>
      <Card>
        <Row label={totals.units === 1 ? 'Custo de 1 unidade' : `Custo de ${totals.units} unidades`} value={formatBRL(totals.cost)} strong />
        {totals.sale > 0 ? <Row label="Venda prevista" value={formatBRL(totals.sale)} /> : null}
        {totals.sale > 0 ? <Row label="Lucro previsto" value={formatBRL(totals.profit)} tone={totals.profit < 0 ? 'rose' : 'emerald'} /> : null}
        {totals.sale > 0 && totals.unpriced > 0 ? (
          <p className="text-sm text-slate-400">{totals.unpriced} sem valor de venda, fora da previsão.</p>
        ) : null}
        {totals.payers.map((p) => (
          <Row key={p.name} label={`${p.name} pagou`} value={formatBRL(p.amount)} />
        ))}
      </Card>

      <SectionTitle>Pedido</SectionTitle>
      <Card>
        <Row label="Data" value={formatDate(purchase.orderedOn)} />
        <Row label="País de origem" value={purchase.originCountry} />
        {purchase.origin ? <Row label="Fornecedor" value={purchase.origin} /> : null}
        {purchase.shippingMethod ? <Row label="Método de envio" value={purchase.shippingMethod} /> : null}
        {foreign ? <Row label={`Cotação (1 ${currency?.name ?? purchase.currency})`} value={`R$ ${rate}`} /> : null}
        {purchase.expectedOn ? <Row label="Previsão de entrega" value={formatDate(purchase.expectedOn)} /> : null}
        {purchase.receivedOn ? <Row label="Recebido em" value={formatDate(purchase.receivedOn)} /> : null}
        {purchase.notes ? <p className="mt-2 whitespace-pre-line text-base text-slate-300">{purchase.notes}</p> : null}
      </Card>

      <SectionTitle>Mercadorias</SectionTitle>
      <div className="space-y-3">
        {purchase.items.map((item) => {
          const cost = lineCost(item, purchase.exchangeRate);
          return (
            <Card key={item.id}>
              <h3 className="text-lg font-semibold text-white">{purchaseItemName(item)}</h3>
              <p className="mb-2 text-sm text-slate-400">
                {[item.typeName, item.color, item.quantity > 1 ? `${item.quantity} unidades (valores de cada uma)` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
              <Row label={inCurrency('Valor', item.unitValue)} value={formatBRL(cost.goods)} />
              <Row
                label={inCurrency(
                  item.servicePercent !== null ? `Taxa de serviço de ${item.servicePercent.toLocaleString('pt-BR')}%` : 'Taxa de serviço',
                  item.serviceValue
                )}
                value={formatBRL(cost.service)}
              />
              <Row label={inCurrency('Frete', item.freightValue)} value={formatBRL(cost.freight)} />
              <Row label="Sem imposto" value={formatBRL(cost.withoutTax)} />
              <Row label={foreign ? 'Taxa de importação' : 'Impostos'} value={formatBRL(cost.importTax)} />
              <Row label="Custo total" value={formatBRL(cost.total)} strong />
              {item.targetSalePrice !== null ? <Row label="Valor de venda" value={formatBRL(item.targetSalePrice)} /> : null}
              {cost.profit !== null ? (
                <Row label="Lucro previsto" value={formatBRL(cost.profit)} tone={cost.profit < 0 ? 'rose' : 'emerald'} />
              ) : null}
              {item.declaredValue !== null ? <Row label="Valor declarado" value={money(item.declaredValue)} /> : null}
              {splitByPayers(cost.total, item.payers).map((p, i) => (
                <Row key={i} label={`${p.name} pagou ${p.percent.toLocaleString('pt-BR')}%`} value={formatBRL(p.amount)} />
              ))}
              {item.stockItems.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2 border-t border-white/10 pt-3">
                  {item.stockItems.map((s, i) => (
                    <Link
                      key={s.id}
                      href={`/app/estoque/${s.id}`}
                      className="inline-flex min-h-11 items-center rounded-xl bg-white/6 px-3 text-base text-white hover:bg-white/10"
                    >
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
