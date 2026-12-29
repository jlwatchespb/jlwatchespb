import { DialogHeader } from '@/components/ui/responsive-dialog';
import Link from 'next/link';
import { Package } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { getItemDetail, listAvailableItemOptions } from '@/lib/domain/app-data';
import { itemTypeName, listItemTypes } from '@/lib/domain/item-types';
import { CostPendingPanel, ProvisionalItemPanel } from '@/components/app/provisional-panels';
import { formatBRL, formatDate } from '@/lib/format';
import { ItemCostsPanel, ItemStatusToggle } from '@/components/app/item-panel';
import { Badge, Card, Row, SectionTitle } from '@/components/ui/layout';
import { ButtonLink } from '@/components/ui/button';
import { ItemForm } from '@/components/app/item-form';
import { RecordTabs } from '@/components/ui/record-tabs';

const statusTone = { available: 'emerald', trade_in: 'sky', reserved: 'amber', sold: 'neutral', preparing: 'violet', returned: 'neutral' } as const;

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { supabase } = await requireSession();
  const [detail, types] = await Promise.all([getItemDetail(supabase, id), listItemTypes(supabase)]);
  if (!detail) return null;
  const { item } = detail;
  const stock = item.isProvisional ? await listAvailableItemOptions(supabase) : [];
  const inStock = item.status === 'disponivel' || item.status === 'reservado';
  const editable = inStock || item.status === 'em_preparacao';
  const attrs = [
    ['Tipo', itemTypeName(types, item.category)],
    ['Marca', item.brand],
    ['Modelo', item.model],
    ['IMEI', item.imei],
    ['Série', item.serialNumber],
    ['Placa', item.plate],
    ['Ano', item.modelYear ? String(item.modelYear) : null],
    ['Identificação', item.identifier],
  ].filter(([, v]) => v) as Array<[string, string]>;

  return (
    <div>
      <DialogHeader
        title={item.name}
        subtitle={
          <span className="flex flex-wrap gap-2">
            <Badge tone={statusTone[item.statusKey]}>{item.statusLabel}</Badge>
            {item.isProvisional ? <Badge tone="amber">Avulsa</Badge> : null}
            {item.costPending ? <Badge tone="rose">Sem custo</Badge> : null}
          </span>
        }
      />
      <div data-immediate>
        <CostPendingPanel itemId={item.id} name={item.name} needed={item.costPending} />
        {item.isProvisional && <ProvisionalItemPanel item={{ id: item.id, name: item.name }} stock={stock} />}
      </div>
      <RecordTabs
        sections={[
          {
            label: 'Dados',
            content: (
              <>
                {editable ? (
                  <ItemForm initial={item} types={types} />
                ) : (
                  <>
                    <div className="flex flex-wrap gap-4">
                      {item.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- URL assinada temporária
                        <img
                          src={item.photoUrl}
                          alt={`Foto de ${item.name}`}
                          className="h-28 w-28 shrink-0 rounded-2xl border border-white/10 object-cover"
                        />
                      ) : (
                        <span className="flex h-28 w-28 shrink-0 items-center justify-center rounded-2xl bg-white/6 text-slate-500">
                          <Package className="h-10 w-10" aria-hidden />
                        </span>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <Row label="Custo total" value={item.costPending ? 'Não informado' : formatBRL(item.totalCost)} strong tone="sky" />
                        <Row label="Venda sugerida" value={item.targetSalePrice !== null ? formatBRL(item.targetSalePrice) : '—'} tone="emerald" />
                        {!item.costPending && item.targetSalePrice !== null ? (
                          <Row label="Margem" value={formatBRL(item.targetSalePrice - item.totalCost)} />
                        ) : null}
                      </div>
                    </div>

                    {attrs.length > 0 || item.description ? (
                      <>
                        <SectionTitle>Detalhes</SectionTitle>
                        <Card>
                          {attrs.map(([k, v]) => (
                            <Row key={k} label={k} value={v} />
                          ))}
                          {item.description ? <p className="mt-2 whitespace-pre-line text-base text-slate-300">{item.description}</p> : null}
                        </Card>
                      </>
                    ) : null}
                  </>
                )}
                {inStock && (
                  <div data-immediate className="mt-5 space-y-3 border-t border-white/10 pt-4">
                    <p className="text-sm text-slate-400">A situação é atualizada imediatamente.</p>
                    <ItemStatusToggle itemId={item.id} status={item.status as 'disponivel' | 'reservado'} />
                    {item.status === 'disponivel' && (
                      <ButtonLink variant="secondary" href={`/app/vendas/nova?item=${item.id}`}>
                        Vender
                      </ButtonLink>
                    )}
                  </div>
                )}
              </>
            ),
          },
          {
            label: 'Custos',
            content: (
              <div data-immediate>
                <p className="mb-3 text-sm text-slate-400">Valores já gravados. Alterações de custos são aplicadas imediatamente.</p>
                <ItemCostsPanel itemId={item.id} acquisitionCost={item.acquisitionCost} costs={detail.costs} editable={inStock} />
              </div>
            ),
          },
          {
            label: 'Histórico',
            content: (
              <>
                <p className="text-slate-400">Cadastro em {formatDate(item.createdAt)}</p>
                {detail.origin ? (
                  <p className="mt-4 text-base text-slate-300">
                    Recebido em troca de{' '}
                    <Link className="text-emerald-300 underline underline-offset-4" href={`/app/clientes/${detail.origin.customerId}`}>
                      {detail.origin.customerName}
                    </Link>{' '}
                    em {formatDate(detail.origin.date)}.
                  </p>
                ) : null}
                {detail.purchase ? (
                  <p className="mt-4 text-base text-slate-300">
                    Comprado no{' '}
                    <Link className="text-emerald-300 underline underline-offset-4" href={`/app/compras/${detail.purchase.id}`}>
                      pedido {detail.purchase.number}
                    </Link>
                    , recebido em {formatDate(detail.purchase.date)}.
                  </p>
                ) : null}
                {detail.sale ? (
                  <p className="mt-4 text-base text-slate-300">
                    Vendido para{' '}
                    <Link className="text-emerald-300 underline underline-offset-4" href={`/app/clientes/${detail.sale.customerId}`}>
                      {detail.sale.customerName}
                    </Link>{' '}
                    em {formatDate(detail.sale.date)} por {formatBRL(detail.sale.value)}.
                  </p>
                ) : null}
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
