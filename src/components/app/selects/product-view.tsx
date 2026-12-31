// Como a mercadoria aparece nos seletores: o do estoque (venda, troca) e o do pedido de compra.
import { Barcode, Package, Tag } from 'lucide-react';
import type { ProductCard } from '@/lib/domain/app-data';
import { formatBRL } from '@/lib/format';
import { CardLine, CardTitle, NameCell, Pill } from './parts';
import type { Column } from './record-select';

type Product = Partial<ProductCard> & { id: string; name: string; targetSalePrice: number | null };

/** A recebida em troca também está livre no estoque. */
export const isAvailable = (p: { statusLabel?: string }) => p.statusLabel === 'Disponível' || p.statusLabel === 'Recebido em troca';

/** `cost`: custo por extenso, quando faz sentido mostrar. */
export function productView<T extends Product>(cost: (product: T) => string | null) {
  const status = (p: T) => <Pill tone={isAvailable(p) ? 'emerald' : 'amber'} className="text-[11px]">{p.statusLabel ?? 'Fora do estoque'}</Pill>;
  const price = (p: T) => (p.targetSalePrice ? formatBRL(p.targetSalePrice) : null);
  return {
    title: 'Selecionar Mercadoria',
    description: 'Busque por título, ID, marca, modelo ou número de série.',
    cardIcon: () => Package,
    photo: (p: T) => p.photoUrl,
    noun: 'mercadorias',
    placeholder: 'Buscar mercadoria por título, #ID, marca, modelo ou série...',
    hint: { code: 'SN-1234', text: 'Busca por Série' },
    terms: (p: T) => [p.name, p.brand, p.model, p.identifier, p.typeName],
    badge: (p: T) => (p.typeName ? <Pill tone="sky">{p.typeName}</Pill> : null),
    card: (p: T) => (
      <>
        <span className="block">
          <CardTitle>{p.name}</CardTitle>
          {p.brand ? (
            <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
              Marca: <span className="font-medium text-foreground/80">{p.brand}</span>
            </span>
          ) : null}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/40 pt-1 text-[11px] text-muted-foreground">
          {p.model ? <CardLine icon={Tag}>Modelo: <strong className="font-medium text-foreground/90">{p.model}</strong></CardLine> : null}
          {p.identifier ? <CardLine icon={Barcode} mono>{p.identifier}</CardLine> : null}
          {cost(p) ? <span>{cost(p)}</span> : null}
        </span>
        {p.description ? <span className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground/80">{p.description}</span> : null}
      </>
    ),
    footer: (p: T) => ({
      left: status(p),
      right: <span className="tabular text-sm font-extrabold tracking-tight text-foreground sm:text-base">{price(p) ?? <span className="text-xs font-semibold">Selecionar</span>}</span>,
    }),
    columns: [
      {
        head: 'Mercadoria',
        cell: (p) => (
          <NameCell icon={Package} photoUrl={p.photoUrl} name={p.name}>
            <span className="text-[11px] text-muted-foreground">{[p.typeName, cost(p)].filter(Boolean).join(' • ')}</span>
          </NameCell>
        ),
      },
      { head: 'Modelo / Série', className: 'hidden md:table-cell', cell: (p) => <span className="font-mono text-[11px] text-muted-foreground">{[p.model, p.identifier].filter(Boolean).join(' · ') || '—'}</span> },
      { head: 'Marca', className: 'hidden sm:table-cell', cell: (p) => <span className="text-muted-foreground">{p.brand || '—'}</span> },
      { head: 'Situação', className: 'w-28 text-center max-sm:hidden', cell: status },
      { head: 'Preço', className: 'w-32 text-right', cell: (p) => <span className="tabular font-extrabold text-foreground">{price(p) ?? '—'}</span> },
    ] satisfies Column<T>[],
  };
}

/** Opções do filtro a partir do que existe na lista. */
export const distinct = (values: Array<string | null | undefined>) =>
  [...new Set(values.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b, 'pt-BR')).map((value) => ({ value, label: value }));
