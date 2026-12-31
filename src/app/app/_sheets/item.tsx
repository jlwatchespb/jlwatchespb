import { DialogHeader } from '@/components/ui/responsive-dialog';
import Link from 'next/link';
import { requireSession } from '@/lib/auth/session';
import { getItemDetail, listAvailableItemOptions } from '@/lib/domain/app-data';
import { BASE_FIELDS, formatField } from '@/lib/domain/item-fields';
import { costTypesOf, fieldsOfType, itemTypeName, listItemTypes } from '@/lib/domain/item-types';
import { CostPendingPanel, ProvisionalItemPanel } from '@/components/app/provisional-panels';
import { formatBRL, formatDate } from '@/lib/format';
import { ItemCostsPanel } from '@/components/app/item-panel';
import { ItemImagesPanel } from '@/components/app/item-images';
import { Badge, Card, Row } from '@/components/ui/layout';
import { ItemForm } from '@/components/app/item-form';
import { RecordTabs } from '@/components/ui/record-tabs';

const statusTone = { available: 'emerald', trade_in: 'sky', reserved: 'amber', sold: 'neutral', preparing: 'violet', returned: 'neutral' } as const;

export default async function ItemPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ aba?: string; liberar?: string }> }) {
  const [{ id }, { aba, liberar }] = await Promise.all([params, searchParams]);
  const { supabase } = await requireSession();
  const [detail, types] = await Promise.all([getItemDetail(supabase, id), listItemTypes(supabase)]);
  if (!detail) return null;
  const { item } = detail;
  const stock = item.isProvisional ? await listAvailableItemOptions(supabase) : [];
  const inStock = item.status === 'disponivel' || item.status === 'reservado';
  const editable = inStock || item.status === 'em_preparacao';
  const fields = fieldsOfType(types, item.category);
  const attrs = [
    ['Tipo', itemTypeName(types, item.category)],
    // Marca e modelo vindos de uma compra aparecem mesmo que o tipo não peça esses campos
    ...[...BASE_FIELDS.filter((b) => !fields.some((f) => f.key === b.key)), ...fields].map((f) => [f.label, formatField(f, item.values[f.key])]),
    ['Identificação', item.identifier],
    ['Preço de venda sugerido', item.targetSalePrice !== null ? formatBRL(item.targetSalePrice) : null],
  ].filter(([, v]) => v) as Array<[string, string]>;

  return (
    <div>
      <DialogHeader
        title={item.name}
        subtitle={
          <span className="flex flex-wrap gap-2">
            <Badge tone={statusTone[item.statusKey]}>{item.statusLabel}</Badge>
            {item.isProvisional ? <Badge tone="amber">Avulsa</Badge> : null}
            {item.costPending && item.status !== 'em_preparacao' ? <Badge tone="rose">Sem custo</Badge> : null}
          </span>
        }
      />
      <div>
        <CostPendingPanel itemId={item.id} name={item.name} needed={item.costPending && item.status !== 'em_preparacao'} />
        {item.isProvisional && <ProvisionalItemPanel item={{ id: item.id, name: item.name }} stock={stock} />}
      </div>
      <RecordTabs
        initial={aba === 'imagens' ? 1 : aba === 'custos' ? 2 : aba === 'historico' ? 3 : 0}
        sections={[
          {
            label: 'Dados',
            content: editable ? (
              <ItemForm initial={item} types={types} releaseReservation={liberar === '1' && item.status === 'reservado'} />
            ) : (
              <Card>
                {attrs.map(([k, v]) => (
                  <Row key={k} label={k} value={v} />
                ))}
                {item.description ? (
                  <>
                    <p className="mt-2 text-base text-slate-400">Descrição</p>
                    <p className="whitespace-pre-line text-base text-white">{item.description}</p>
                  </>
                ) : null}
                {attrs.length === 0 && !item.description ? <p className="text-slate-400">Sem outros dados.</p> : null}
              </Card>
            ),
          },
          {
            label: 'Imagens',
            content: <ItemImagesPanel itemId={item.id} images={detail.images} editable={editable} />,
          },
          {
            label: 'Custos',
            content: (
              <div>
                <p className="mb-3 text-sm text-slate-400">Valores já gravados. Alterações de custos são aplicadas imediatamente.</p>
                <ItemCostsPanel itemId={item.id} acquisitionCost={item.acquisitionCost} salePrice={item.targetSalePrice} costPending={item.costPending} costs={detail.costs} costTypes={costTypesOf(types, item.category)} editable={inStock} />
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
                    {detail.purchase.date ? 'Comprado no' : 'Está no'}{' '}
                    <Link className="text-emerald-300 underline underline-offset-4" href={`/app/compras/${detail.purchase.id}`}>
                      pedido {detail.purchase.number}
                    </Link>
                    {detail.purchase.date ? `, recebido em ${formatDate(detail.purchase.date)}.` : ', que ainda não deu entrada no estoque. O custo vem dele.'}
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
