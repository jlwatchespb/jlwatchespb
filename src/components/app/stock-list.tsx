'use client';
import { Records, RecordLink, Cell } from '@/components/ui/records';
import { useState } from 'react';
import { Package, Search } from 'lucide-react';
import type { StockItemView } from '@/lib/domain/app-data';
import { formatBRL, matchesSearch } from '@/lib/format';
import { Badge } from '@/components/ui/layout';

type Filter = 'disponiveis' | 'reservados' | 'vendidos' | 'revisar' | 'todos';

const statusTone = { available: 'emerald', trade_in: 'sky', reserved: 'amber', sold: 'neutral', preparing: 'violet', returned: 'neutral' } as const;

export function StockList({ items, initialFilter = 'disponiveis' }: { items: StockItemView[]; initialFilter?: Filter }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(initialFilter);

  const byFilter = (i: StockItemView) =>
    filter === 'disponiveis'
      ? i.status === 'disponivel' || i.status === 'em_preparacao'
      : filter === 'reservados'
        ? i.status === 'reservado'
        : filter === 'vendidos'
          ? i.status === 'vendido'
          : filter === 'revisar'
            ? i.isProvisional || i.costPending
            : true;
  const visible = items.filter(byFilter).filter((i) => matchesSearch(query, i.name, i.brand, i.model, i.imei, i.plate, i.serialNumber, i.identifier));
  const label: Record<Filter, string> = {
    disponiveis: 'Disponíveis',
    reservados: 'Reservados',
    vendidos: 'Vendidos',
    revisar: 'Revisar',
    todos: 'Todos',
  };
  const hasReview = items.some((i) => i.isProvisional || i.costPending);
  const filters = (Object.keys(label) as Filter[]).filter((f) => f !== 'revisar' || hasReview || filter === 'revisar');

  return (
    <div className="space-y-4">
      <div className="list-tools">
        <div>
          <div className="relative">
            <label htmlFor="buscar-estoque" className="sr-only">
              Buscar no estoque
            </label>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" aria-hidden />
            <input
              id="buscar-estoque"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar (nome, IMEI, placa)"
              className="min-h-12 w-full rounded-xl border border-white/10 bg-slate-900/80 pl-12 pr-4 text-base text-white placeholder-slate-500 focus:border-emerald-400"
            />
          </div>

          <div role="tablist" aria-label="Filtro do estoque" className="flex gap-2 overflow-x-auto pb-1">
            {filters.map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${filter === f ? 'bg-white text-slate-900' : 'bg-white/6 text-slate-300 hover:bg-white/10'}`}
              >
                {label[f]}
              </button>
            ))}
          </div>
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="py-6 text-center text-base text-slate-400">{query ? `Nada com “${query}”.` : 'Nenhuma mercadoria neste filtro.'}</p>
      ) : (
        <Records label="Lista de estoque" columns={['Mercadoria', 'Identificação', 'Situação', 'Custo total', 'Venda sugerida', 'Ações']}>
          {visible.map((i) => (
            <tr key={i.id}>
              <Cell label="Mercadoria">
                <div className="flex items-center gap-3">
                  {i.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- URL assinada
                    <img src={i.photoUrl} alt="" className="size-10 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-white/5 text-slate-400">
                      <Package size={20} />
                    </span>
                  )}
                  <div>
                    <RecordLink href={`/app/estoque/${i.id}`}>{i.name}</RecordLink>
                    <small>{[i.brand, i.model].filter(Boolean).join(' · ')}</small>
                  </div>
                </div>
              </Cell>
              <Cell label="Identificação">{[i.identifier, i.serialNumber, i.imei, i.plate].filter(Boolean).join(' · ') || '—'}</Cell>
              <Cell label="Situação">
                <div className="flex flex-wrap gap-1">
                  <Badge tone={statusTone[i.statusKey]}>{i.statusLabel}</Badge>
                  {i.isProvisional && <Badge tone="amber">Avulsa</Badge>}
                  {i.costPending && <Badge tone="rose">Sem custo</Badge>}
                </div>
              </Cell>
              <Cell label="Custo total">{i.costPending ? '—' : formatBRL(i.totalCost)}</Cell>
              <Cell label="Venda sugerida">
                <strong>{i.targetSalePrice !== null ? formatBRL(i.targetSalePrice) : '—'}</strong>
              </Cell>
              <Cell label="Ações">
                {i.status === 'disponivel' ? (
                  <a href={`/app/vendas/nova?item=${i.id}`}>Vender</a>
                ) : i.status === 'reservado' ? (
                  <a href={`/app/estoque/${i.id}`}>Liberar reserva</a>
                ) : null}
              </Cell>
            </tr>
          ))}
        </Records>
      )}
    </div>
  );
}
