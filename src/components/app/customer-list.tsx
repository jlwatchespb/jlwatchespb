'use client';
import { Records, RecordLink, Cell } from '@/components/ui/records';
import { RecordActions } from './record-actions';
import { useState } from 'react';
import { Search } from 'lucide-react';
import type { CustomerListItem } from '@/lib/domain/app-data';
import { formatBRL, formatPhone, matchesSearch } from '@/lib/format';

type Filter = 'todos' | 'devendo' | 'atrasados' | 'avulsos' | 'inativos';

export function CustomerList({ customers, initialFilter = 'todos' }: { customers: CustomerListItem[]; initialFilter?: Filter }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>(initialFilter);

  const visible = customers
    .filter((c) => (filter === 'devendo' ? c.owes > 0 : filter === 'atrasados' ? c.overdue > 0 : filter === 'avulsos' ? c.isProvisional : filter === 'inativos' ? !c.isActive : true))
    .filter((c) => matchesSearch(query, c.name, c.tradeName, c.phone, c.document, c.document?.replace(/[^A-Z0-9]/gi, '')));

  const counts = {
    todos: customers.length,
    devendo: customers.filter((c) => c.owes > 0).length,
    atrasados: customers.filter((c) => c.overdue > 0).length,
    avulsos: customers.filter((c) => c.isProvisional).length,
    inativos: customers.filter((c) => !c.isActive).length,
  };
  const filters: Filter[] = ['todos', 'devendo', 'atrasados', ...(['avulsos', 'inativos'] as const).filter((f) => counts[f] > 0 || filter === f)];
  const labels: Record<Filter, string> = { todos: 'Todos', devendo: 'Devendo', atrasados: 'Atrasados', avulsos: 'Avulsos', inativos: 'Inativos' };

  return (
    <div className="space-y-4">
      <div className="list-tools">
        <div>
          <div className="relative">
            <label htmlFor="buscar-cliente" className="sr-only">
              Buscar cliente
            </label>
            <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-slate-500" aria-hidden />
            <input
              id="buscar-cliente"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar cliente"
              className="min-h-12 w-full rounded-xl border border-white/10 bg-slate-900/80 pl-12 pr-4 text-base text-white placeholder-slate-500 focus:border-emerald-400"
            />
          </div>

          <div role="tablist" aria-label="Filtro" className="flex gap-2 overflow-x-auto pb-1">
            {filters.map((f) => (
              <button
                key={f}
                type="button"
                role="tab"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold capitalize ${filter === f ? 'bg-white text-slate-900' : 'bg-white/6 text-slate-300 hover:bg-white/10'}`}
              >
                {labels[f]} ({counts[f]})
              </button>
            ))}
          </div>
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="py-6 text-center text-base text-slate-400">{query ? `Nenhum cliente com “${query}”.` : 'Nenhum cliente neste filtro.'}</p>
      ) : (
        <Records label="Lista de clientes" columns={['Cliente', 'Telefone', 'Em aberto', 'Atrasado', 'Ações']}>
          {visible.map((c) => (
            <tr key={c.id}>
              <Cell label="Cliente">
                <RecordLink href={`/app/clientes/${c.id}`}>{c.name}</RecordLink> {c.isProvisional && <span className="text-amber-200">Avulso</span>}
                {!c.isActive && <span className="text-rose-200">Inativo</span>}
                {c.tradeName ? <small>{c.tradeName}</small> : null}
              </Cell>
              <Cell label="Telefone">{c.phone ? formatPhone(c.phone) : '—'}</Cell>
              <Cell label="Em aberto">
                <span className={c.owes ? 'text-amber-300' : ''}>{c.owes ? formatBRL(c.owes) : 'Nada em aberto'}</span>
              </Cell>
              <Cell label="Atrasado">
                <span className={c.overdue ? 'text-rose-300' : ''}>{formatBRL(c.overdue)}</span>
              </Cell>
              <Cell label="Ações">
                <RecordActions
                  kind="customers"
                  recordId={c.id}
                  name={c.name}
                  blocked={c.owes > 0 ? 'Este cliente tem saldo em aberto. O cadastro precisa ser mantido para preservar o histórico.' : undefined}
                  links={[{ label: 'Editar', href: `/app/clientes/${c.id}` }]}
                />
              </Cell>
            </tr>
          ))}
        </Records>
      )}
    </div>
  );
}
