'use client';
import { Records, RecordLink, Cell } from '@/components/ui/records';
import { RecordActions } from './record-actions';
import { useState } from 'react';
import type { DealCardView } from '@/lib/domain/app-data';
import { formatBRL, formatShortDate, matchesSearch } from '@/lib/format';
import { Badge } from '@/components/ui/layout';

type Filter = 'todos' | 'venda' | 'troca' | 'compra';
const LABEL: Record<Filter, string> = { todos: 'Todos', venda: 'Vendas', troca: 'Trocas', compra: 'Compras' };
const TONE = { venda: 'emerald', troca: 'sky', compra: 'violet', outro: 'neutral' } as const;

export function DealsList({ deals }: { deals: DealCardView[] }) {
  const [filter, setFilter] = useState<Filter>('todos');
  const [query, setQuery] = useState('');
  const hasPurchases = deals.some((d) => d.type === 'compra');
  const filters = ['todos', 'venda', 'troca', ...(hasPurchases ? ['compra'] : [])] as Filter[];
  const visible = deals.filter((d) => (filter === 'todos' ? true : d.type === filter)).filter((d) => matchesSearch(query, d.title, d.customerName));

  return (
    <div className="space-y-4">
      <div className="list-tools">
        <div>
          <label htmlFor="buscar-venda" className="sr-only">
            Buscar venda
          </label>
          <input
            id="buscar-venda"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar por cliente ou mercadoria"
            className="min-h-12 w-full rounded-xl border border-white/10 bg-slate-900/80 px-4 text-base text-white placeholder-slate-500 focus:border-emerald-400"
          />
          <div role="tablist" aria-label="Tipo de operação" className="flex gap-2 overflow-x-auto pb-1">
            {filters.map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${filter === f ? 'bg-white text-slate-900' : 'bg-white/6 text-slate-300 hover:bg-white/10'}`}
              >
                {LABEL[f]}
              </button>
            ))}
          </div>
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="py-6 text-center text-base text-slate-400">{query ? 'Nenhum resultado para esta busca.' : 'Nenhum registro neste filtro.'}</p>
      ) : (
        <Records label="Lista de vendas" columns={['Mercadoria', 'Data', 'Tipo', 'Cliente', 'Total', 'Movimentos', 'Ações']}>
          {visible.map((d) => (
            <tr key={d.id}>
              <Cell label="Mercadoria">
                <RecordLink href={`/app/vendas/${d.id}`}>{d.title}</RecordLink>
              </Cell>
              <Cell label="Data">{formatShortDate(d.date)}</Cell>
              <Cell label="Tipo">
                <Badge tone={TONE[d.type]}>{d.typeLabel}</Badge>
              </Cell>
              <Cell label="Cliente">{d.customerName}</Cell>
              <Cell label="Total">{formatBRL(d.totalValue)}</Cell>
              <Cell label="Movimentos">
                <div>
                  {d.received > 0 && <p>{formatBRL(d.received)} recebido</p>}
                  {d.toReceive > 0 && <p className="text-amber-300">{formatBRL(d.toReceive)} a receber</p>}
                  {d.paid > 0 && <p>{formatBRL(d.paid)} pago</p>}
                  {d.toPay > 0 && <p className="text-rose-300">{formatBRL(d.toPay)} a pagar</p>}
                </div>
              </Cell>
              <Cell label="Ações">
                <RecordActions
                  kind="deals"
                  recordId={d.id}
                  name={`${d.title} · ${d.customerName} · ${formatBRL(d.totalValue)}`}
                  blocked={d.toReceive > 0 || d.toPay > 0 ? 'Há saldo em aberto. Quite o saldo antes de excluir da lista.' : undefined}
                  links={[{ label: `Editar ${d.typeLabel.toLocaleLowerCase('pt-BR')}`, href: `/app/vendas/${d.id}/editar` }]}
                />
              </Cell>
            </tr>
          ))}
        </Records>
      )}
    </div>
  );
}
