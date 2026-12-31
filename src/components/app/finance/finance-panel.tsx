'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Ellipsis, Plus, SlidersHorizontal, Settings2 } from 'lucide-react';
import { toast } from 'sonner';
import { financeCommand, loadFinanceData, loadFinancePage } from '@/app/actions/finance';
import {
  choices,
  type DealBalance,
  type FinanceData,
  type FinancePage,
  type OrderBalance,
  type TransactionRow,
} from '@/lib/domain/finance';
import { formatBRL, formatDate } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { SelectField, TextField } from '@/components/ui/form';
import { DateField } from '@/components/ui/date-field';
import { Alert } from '@/components/ui/layout';
import { Modal } from '@/components/ui/modal';
import { Popover, leftBy } from '@/components/ui/popover';
import { SelectorField } from '@/components/app/selects/record-select';
import { UserSelect } from '@/components/app/selects/user-select';
import { states } from './transaction-layout';
import { TransactionDialog, type TransactionMode } from './transaction-dialog';

const tabs = { flow: 'Fluxo de caixa', out: 'A pagar', in: 'A receber', paid: 'Liquidadas' };
type Filters = Record<string, string>;
type Operation = 'settle' | 'edit' | 'reverse' | 'cancel';
const labels = {
  settle: 'Registrar baixa',
  edit: 'Editar',
  reverse: 'Estornar baixa',
  cancel: 'Cancelar transação',
};

function Metrics({ items }: { items: [string, number, string?][] }) {
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
      {items.map(([label, value, color]) => (
        <div key={label} className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.035] p-3 max-sm:last:col-span-2">
          <dt className="text-xs font-medium text-slate-400">{label}</dt>
          <dd className={'mt-1 text-lg leading-tight font-semibold tabular-nums wrap-anywhere ' + (color ?? 'text-white')}>
            {formatBRL(value)}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function OrderProgress({ order: o }: { order: OrderBalance }) {
  const paid = o.cost ? (100 * o.paid) / o.cost : 0;
  const pending = o.cost ? (100 * o.pending) / o.cost : 0;
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between text-sm">
        <h3 className="font-semibold">Progresso do pagamento</h3>
        <span className="font-semibold text-emerald-300">
          {o.cost > 0 && o.remaining === 0
            ? 'Quitado'
            : paid.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '% pago'}
        </span>
      </div>
      <div
        className="flex h-3 overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-label="Percentual pago"
        aria-valuenow={paid}
      >
        <span className="bg-emerald-400" style={{ width: paid + '%' }} />
        <span className="bg-amber-300" style={{ width: pending + '%' }} />
      </div>
      <Metrics
        items={[
          ['Total do pedido', o.cost],
          ['Pago', o.paid, 'text-emerald-300'],
          ['Agendado', o.pending, 'text-amber-300'],
          ['Falta pagar', o.remaining],
          ['Disponível para lançar', o.available],
        ]}
      />
    </section>
  );
}

function DealProgress({ deal: d }: { deal: DealBalance }) {
  // Na troca o acerto em dinheiro pode ser um pagamento da loja.
  const outgoing = d.received + d.toReceive === 0 && d.paid + d.toPay > 0;
  const done = outgoing ? d.paid : d.received;
  const left = outgoing ? d.toPay : d.toReceive;
  const percent = done + left > 0 ? Math.min(100, Math.max(0, (100 * done) / (done + left))) : 0;
  const word = outgoing ? 'pago' : 'recebido';
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between text-sm">
        <h3 className="font-semibold">Progresso do {outgoing ? 'pagamento' : 'recebimento'}</h3>
        <span className="font-semibold text-emerald-300">
          {left === 0 ? 'Quitado' : percent.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '% ' + word}
        </span>
      </div>
      <div
        className="h-3 overflow-hidden rounded-full bg-white/10"
        role="progressbar"
        aria-label={'Percentual ' + word}
        aria-valuenow={left === 0 ? 100 : percent}
      >
        <div className="h-full bg-emerald-400" style={{ width: (left === 0 ? 100 : percent) + '%' }} />
      </div>
      <Metrics
        items={[
          ['Total da ' + d.label.toLocaleLowerCase('pt-BR'), d.total],
          ...(outgoing
            ? []
            : ([
                ['Recebido', d.received, 'text-emerald-300'],
                ['Falta receber', d.toReceive, 'text-amber-300'],
              ] as [string, number, string][])),
          ...(d.paid + d.toPay > 0
            ? ([
                ['Pago', d.paid],
                ['Falta pagar', d.toPay, 'text-rose-300'],
              ] as [string, number, string?][])
            : []),
        ]}
      />
    </section>
  );
}

function FiltersPanel({ data, filters, set }: { data: FinanceData; filters: Filters; set: (k: string, v: string) => void }) {
  const [expanded, expand] = useState(false);
  const payer = filters.person
    ? { id: filters.person, name: data.people.find((p) => p.value === filters.person)?.label ?? 'Usuário', email: null }
    : null;
  const opts = (values: string[]) => values.map((value) => ({ value, label: value }));
  const select = (key: string, label: string, options: { value: string; label: string }[]) => (
    <SelectField
      label={label}
      options={[{ value: '', label: 'Todos' }, ...options]}
      value={filters[key] ?? ''}
      onChange={(v) => set(key, v)}
    />
  );
  return (
    <div className="space-y-3">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            label="Buscar"
            type="search"
            placeholder="Descrição, pessoa ou pedido"
            value={filters.q ?? ''}
            onChange={(e) => set('q', e.target.value)}
          />
        </div>
        <Button variant="secondary" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <SlidersHorizontal size={17} />
          Filtros
        </Button>
      </div>
      {expanded && (
        <div className="grid gap-3 rounded-2xl border border-white/10 p-4 sm:grid-cols-2 lg:grid-cols-3">
          <DateField label="De" value={filters.from ?? ''} onChange={(v) => set('from', v)} />
          <DateField label="Até" value={filters.to ?? ''} onChange={(v) => set('to', v)} />
          {select('account', 'Conta', [{ value: 'none', label: 'Sem conta' }, ...choices(data.options, 'account', true)])}
          {select('category', 'Categoria', choices(data.options, 'category', true))}
          {select('method', 'Forma de pagamento', choices(data.options, 'method', true))}
          {select('chart', 'Plano de conta', choices(data.options, 'chart', true))}
          {select('cost_center', 'Centro de custo', choices(data.options, 'cost_center', true))}
          <SelectorField label="Usuário vinculado" placeholder="Todos" value={payer?.name} onClear={() => set('person', '')}>
            {(close) => <UserSelect selected={payer} onSelect={(u) => set('person', u.id)} onClose={close} />}
          </SelectorField>
          {select('origin', 'Origem', opts(['Compra', 'Venda ou troca', 'Avulsa']))}
          {select(
            'status',
            'Situação',
            Object.entries(states).map(([value, label]) => ({ value, label }))
          )}
          <Button variant="ghost" className="self-end" onClick={() => set('clear', '')}>
            Limpar filtros
          </Button>
        </div>
      )}
    </div>
  );
}

function Actions({ row, choose, locked }: { row: TransactionRow; choose: (op: Operation) => void; locked: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [open, toggle] = useState(false);
  const actions: Operation[] = ['edit'];
  if (!locked && !row.realized) {
    actions.push('settle');
    if (row.entry_id && !row.paid_amount) actions.push('cancel');
  }
  if (!locked && row.status === 'paid' && row.settlement_id) actions.push('reverse');
  return (
    <>
      <Button
        ref={ref}
        size="sm"
        variant="ghost"
        aria-expanded={open}
        aria-label={'Ações de ' + row.description}
        onClick={() => toggle(!open)}
      >
        <Ellipsis size={20} />
      </Button>
      {open && (
        <Popover anchor={ref} align="end" onClose={() => toggle(false)} matchWidth={false} className="w-52">
          <div
            onBlur={(e) => {
              if (leftBy(e) && e.relatedTarget !== ref.current) toggle(false);
            }}
          >
            {actions.map((o, i) => (
              <button
                type="button"
                key={o}
                data-autofocus={!i || undefined}
                className={
                  'block min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-white/10 ' +
                  (o === 'reverse' || o === 'cancel' ? 'text-rose-300' : '')
                }
                onClick={() => {
                  toggle(false);
                  ref.current?.focus();
                  choose(o);
                }}
              >
                {labels[o]}
              </button>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

/** `purchase` e `deal`: financeiro de um pedido ou de uma venda; as transações novas nascem vinculadas a eles. */
export function FinancePanel({
  purchase,
  deal: dealId,
  onChanged,
  dirty = false,
  initialTab = 'flow',
  initialAccount,
  initialStatus,
}: {
  purchase?: string;
  deal?: string;
  onChanged?: () => void;
  dirty?: boolean;
  initialTab?: string;
  initialAccount?: string;
  initialStatus?: string;
}) {
  const [filters, setFilters] = useState<Filters>({
    ...(initialAccount && { account: initialAccount }),
    ...(initialStatus && { status: initialStatus }),
  });
  const [tab, setTab] = useState(purchase || dealId ? 'all' : Object.hasOwn(tabs, initialTab) ? initialTab : 'flow');
  const [index, setIndex] = useState(0);
  const [version, refresh] = useState(0);
  const [data, setData] = useState<FinanceData>();
  const [result, setResult] = useState<{ page: FinancePage; order?: OrderBalance; deal?: DealBalance }>();
  const [failed, fail] = useState(false);
  const [mode, setMode] = useState<TransactionMode>();
  const [dialog, show] = useState<{ op: 'cancel' | 'reverse'; row: TransactionRow }>();
  const [busy, setBusy] = useState(false);
  const order = result?.order;
  const deal = result?.deal;
  const page = result?.page;
  const locked = dirty || order?.stage === 'cancelado';
  useEffect(() => {
    let alive = true;
    loadFinanceData()
      .then((d) => {
        if (alive) setData(d);
      })
      .catch(() => {
        if (alive) fail(true);
      });
    return () => {
      alive = false;
    };
  }, [version]);
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(
      () => {
        loadFinancePage({ ...filters, tab, page: index, ...(purchase && { purchase }), ...(dealId && { deal: dealId }) })
          .then((d) => {
            if (alive) setResult(d);
          })
          .catch(() => {
            if (alive) fail(true);
          });
      },
      filters.q ? 280 : 0
    );
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [tab, index, filters, version, purchase, dealId]);
  function reload() {
    fail(false);
    setIndex(0);
    setResult(undefined);
    refresh((v) => v + 1);
  }
  function saved(nextTab?: string) {
    if (nextTab && !purchase && !dealId) setTab(nextTab);
    setMode(undefined);
    show(undefined);
    reload();
    onChanged?.();
  }
  async function confirm() {
    if (!dialog || busy) return;
    setBusy(true);
    try {
      const res = await financeCommand({
        action: dialog.op,
        id: dialog.op === 'cancel' ? dialog.row.entry_id : dialog.row.id,
        revision: dialog.row.revision,
        request_id: crypto.randomUUID(),
      });
      if (res.error) return toast.error(res.error);
      toast.success(dialog.op === 'cancel' ? 'Transação cancelada.' : 'Baixa estornada.');
      saved();
    } catch {
      toast.error('Falha de conexão. Atualize a lista.');
    } finally {
      setBusy(false);
    }
  }
  if (failed)
    return (
      <Alert>
        Falha ao carregar o financeiro.{' '}
        <Button variant="secondary" onClick={reload}>
          Tentar novamente
        </Button>
      </Alert>
    );
  if (!page || !data)
    return (
      <p role="status" className="py-8 text-sm text-slate-400">
        Carregando financeiro…
      </p>
    );
  const account = data.options.find((o) => o.id === filters.account);
  const add = (
    <Button
      disabled={locked || (order && order.available <= 0) || (deal && !deal.open)}
      onClick={() => setMode({ action: 'create' })}
    >
      <Plus size={18} />
      Nova transação
    </Button>
  );
  return (
    <div className="min-w-0 space-y-5">
      {order ? (
        <>
          <OrderProgress order={order} />
          {dirty && (
            <Alert>Salve as alterações do pedido para movimentar o financeiro. Os valores acima são do pedido salvo.</Alert>
          )}
          {order.stage === 'cancelado' && <Alert>Pedido cancelado. O histórico permanece disponível.</Alert>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Transações do pedido</h3>
            {add}
          </div>
          {!locked && order.available === 0 && order.pending > 0 && (
            <p className="text-sm text-amber-200">Todo o saldo está agendado. Use Registrar baixa nas ações da parcela.</p>
          )}
        </>
      ) : deal ? (
        <>
          <DealProgress deal={deal} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Transações da {deal.label.toLocaleLowerCase('pt-BR')}</h3>
            {add}
          </div>
          {!deal.open && <p className="text-sm text-slate-400">Não há saldo em aberto para registrar.</p>}
        </>
      ) : (
        <>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold">Financeiro</h1>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                aria-label="Contas e cadastros"
                className="flex min-h-11 min-w-11 items-center justify-center gap-2 text-sm text-slate-300 hover:text-white"
                href="/app/configuracoes/financeiro"
              >
                <Settings2 size={18} />
                <span className="hidden sm:inline">Contas e cadastros</span>
              </Link>
              {add}
            </div>
          </header>
          <Metrics
            items={[
              ['Entradas', page.income, 'text-emerald-300'],
              ['Saídas', page.expense, 'text-rose-300'],
              ['Saldo do período', page.income - page.expense],
              ['A pagar', page.payable, 'text-amber-300'],
              ['A receber', page.receivable],
            ]}
          />
          {account && (
            <p className="text-sm text-slate-300">
              {account.name} · Saldo atual <b>{formatBRL(account.balance)}</b>
            </p>
          )}
          <nav aria-label="Visão financeira" className="flex flex-wrap gap-x-4 border-b border-white/10">
            {Object.entries(tabs).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={tab === id}
                className="min-h-11 border-b-2 border-transparent text-sm font-semibold text-slate-400 aria-pressed:border-emerald-400 aria-pressed:text-white"
                onClick={() => {
                  setIndex(0);
                  setTab(id);
                }}
              >
                {label}
              </button>
            ))}
          </nav>
          <FiltersPanel
            data={data}
            filters={filters}
            set={(k, v) => {
              setIndex(0);
              setFilters((prev) => {
                const next = { ...prev };
                if (v) next[k] = v;
                else delete next[k];
                return k === 'clear' ? {} : next;
              });
            }}
          />
        </>
      )}
      <section className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-white/[.025] px-3 sm:px-4">
        {page.rows.length === 0 && (
          <p className="py-10 text-center text-sm text-slate-400">
            {Object.keys(filters).length ? 'Nenhuma transação com esses filtros.' : 'Nenhuma transação nesta visão.'}
          </p>
        )}
        {page.rows.map((row) => {
          const incoming = row.direction === 'IN';
          const Icon = incoming ? ArrowDownLeft : ArrowUpRight;
          const payer = row.linked_user_id
            ? (data.people.find((p) => p.value === row.linked_user_id)?.label ?? 'Usuário inativo')
            : null;
          return (
            <div key={row.id} className="flex min-w-0 items-center gap-1 py-2 sm:gap-3">
              <button
                type="button"
                onClick={() => setMode({ action: 'edit', row })}
                className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-xl py-2 text-left hover:bg-white/5 md:grid-cols-[minmax(0,1fr)_minmax(6rem,.45fr)_auto]"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <Icon
                    size={19}
                    className={'hidden shrink-0 sm:block ' + (incoming ? 'text-emerald-300' : 'text-rose-300')}
                  />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">
                      {row.description}
                      {row.total_installments && row.total_installments > 1
                        ? ' · ' + row.installment_number + '/' + row.total_installments
                        : ''}
                    </span>
                    <span className="block truncate text-xs text-slate-400">
                      {formatDate(row.date)} · {row.purchase_number ? 'Pedido ' + row.purchase_number : row.origin}
                      {row.party ? ' · ' + row.party : ''}
                      {payer && ' · Usuário ' + payer}
                    </span>
                  </span>
                </span>
                <span className="hidden min-w-0 md:block">
                  <span className="block truncate text-sm">
                    {data.options.find((o) => o.id === row.account_id)?.name ?? 'Sem conta'}
                  </span>
                  <span className="block truncate text-xs text-slate-400">
                    {data.options.find((o) => o.id === row.method_id)?.name ?? '—'}
                  </span>
                </span>
                <span className="text-right">
                  <span
                    className={
                      'block text-sm font-semibold tabular-nums ' + (incoming ? 'text-emerald-300' : 'text-rose-300')
                    }
                  >
                    {incoming ? '+ ' : '− '}
                    {formatBRL(row.amount)}
                  </span>
                  {row.gross_amount !== row.amount && (
                    <span className="block text-xs text-slate-400">de {formatBRL(row.gross_amount)}</span>
                  )}
                  <span className={'block text-xs ' + (row.status === 'overdue' ? 'text-amber-300' : 'text-slate-400')}>
                    {states[row.status]}
                  </span>
                </span>
              </button>
              <Actions
                row={row}
                locked={locked || data.purchases.some((p) => p.id === row.purchase_id && p.stage === 'cancelado')}
                choose={(op) => (op === 'edit' || op === 'settle' ? setMode({ action: op, row }) : show({ op, row }))}
              />
            </div>
          );
        })}
      </section>
      {!deal && (page.count > 30 || index > 0) && (
        <div className="flex items-center justify-between gap-2 text-sm">
          <Button size="sm" variant="secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}>
            Anterior
          </Button>
          {index + 1} de {Math.ceil(page.count / 30)}
          <Button
            size="sm"
            variant="secondary"
            disabled={(index + 1) * 30 >= page.count}
            onClick={() => setIndex(index + 1)}
          >
            Próxima
          </Button>
        </div>
      )}
      {mode && (
        <TransactionDialog
          key={mode.action}
          mode={mode}
          order={order}
          deal={deal}
          data={data}
          locked={locked}
          onSaved={saved}
          onChanged={() => {
            refresh((v) => v + 1);
            onChanged?.();
          }}
          onClose={() => setMode(undefined)}
        />
      )}
      {dialog && (
        <Modal
          title={labels[dialog.op] + '?'}
          alertDescriptionId="confirm-finance"
          busy={busy}
          onClose={() => show(undefined)}
        >
          <p id="confirm-finance">
            {dialog.op === 'cancel'
              ? 'Todas as parcelas desta transação serão canceladas.'
              : 'O estorno será registrado na mesma conta e o saldo será recalculado.'}{' '}
            {dialog.row.description} · {formatBRL(dialog.op === 'cancel' ? dialog.row.entry_amount : dialog.row.amount)}
          </p>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" disabled={busy} onClick={() => show(undefined)}>
              Voltar
            </Button>
            <Button variant="danger" loading={busy} onClick={confirm}>
              Confirmar
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
