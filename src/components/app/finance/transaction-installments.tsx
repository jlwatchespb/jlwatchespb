import { useState } from 'react';
import { AlertTriangle, CalendarClock, CheckCircle2, Clock, SlidersHorizontal } from 'lucide-react';
import type { TransactionActivity } from '@/lib/domain/transaction-activity';
import type { TransactionRow } from '@/lib/domain/finance';
import { todayISO } from '@/lib/domain/loan-plan';
import { formatBRL, formatDate } from '@/lib/format';
import { InstallmentsEditor } from './installments-editor';
import { ReparcelEditor } from './parts-editor';
import { Empty, flatButton } from './transaction-layout';

type Schedule = NonNullable<TransactionActivity['schedule']>;

function InstallmentStatus({ part, today }: { part: Schedule['installments'][number]; today: string }) {
  if (part.status === 'renegotiated') return <span className="text-xs text-muted-foreground">Renegociada</span>;
  const [label, Icon, color] =
    part.balance === 0
      ? (['Realizada', CheckCircle2, 'text-money-profit'] as const)
      : part.due_date < today
        ? (['Vencida', AlertTriangle, 'text-rose-300'] as const)
        : ([part.paid_value > 0 ? 'Parcial' : 'Pendente', Clock, 'text-amber-300'] as const);
  return (
    <span className={'inline-flex items-center gap-1 text-xs ' + color}>
      <Icon className="size-3" aria-hidden />
      {label}
    </span>
  );
}

export function TransactionInstallments({
  schedule,
  row,
  source,
  readOnly,
  dirty,
  onSaved,
}: {
  schedule: Schedule;
  row: TransactionRow;
  /** Pedido, venda ou troca de onde as parcelas vêm. */
  source?: string;
  readOnly: boolean;
  dirty: boolean;
  onSaved: () => void;
}) {
  const [editor, edit] = useState<'adjust' | 'reparcel'>();
  const { total, paid, pending, remaining, installments } = schedule;
  const adjustable = readOnly ? [] : installments.filter((part) => part.adjustable);
  const reparcelable = !readOnly && installments.some((part) => part.own && part.open);
  if (editor === 'adjust')
    return <InstallmentsEditor parts={adjustable} row={row} onClose={() => edit(undefined)} onSaved={onSaved} />;
  if (editor === 'reparcel')
    return <ReparcelEditor schedule={installments} row={row} onClose={() => edit(undefined)} onSaved={onSaved} />;
  const percent = total > 0 ? Math.min(100, Math.max(0, (paid * 100) / total)) : 0;
  const today = todayISO();
  const incoming =
    (row.direction === 'IN' && row.status !== 'reversal') || (row.direction === 'OUT' && row.status === 'reversal');
  const metrics: [string, number][] = [
    [row.purchase_id ? 'Total do pedido' : 'Total do lançamento', total],
    [incoming ? 'Recebido' : 'Pago', paid],
    row.purchase_id ? ['Pendente', pending] : ['Abatimentos', installments.reduce((sum, i) => sum + i.adjusted_value, 0)],
    ['Falta para quitar', remaining],
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{source ? 'Pagamentos: ' + source : 'Parcelas deste lançamento'}</h3>
          <p className="text-xs text-muted-foreground">
            {installments.length === 1 ? '1 lançamento encontrado.' : installments.length + ' lançamentos encontrados.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {adjustable.length > 0 && (
            <button type="button" className={flatButton} disabled={dirty} onClick={() => edit('adjust')}>
              <SlidersHorizontal className="size-3.5" aria-hidden /> Ajustar parcelas
            </button>
          )}
          {reparcelable && (
            <button type="button" className={flatButton} disabled={dirty} onClick={() => edit('reparcel')}>
              <CalendarClock className="size-3.5" aria-hidden /> Reparcelar
            </button>
          )}
        </div>
      </div>
      {(adjustable.length > 0 || reparcelable) && dirty && (
        <p className="text-xs text-amber-300">Salve as alterações da aba Detalhes antes de ajustar as parcelas.</p>
      )}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {metrics.map(([label, value], index) => (
          <div
            key={label}
            className={'border p-3 ' + (index === 3 ? 'border-money-sale bg-money-sale/5' : 'border-border bg-card')}
          >
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
            <dd className={'mt-1 font-bold tabular-nums ' + (index === 3 ? 'text-base text-money-sale' : 'text-sm')}>
              {formatBRL(value)}
            </dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1">
        <div
          role="progressbar"
          aria-label={incoming ? 'Percentual recebido' : 'Percentual pago'}
          aria-valuenow={percent}
          className="h-2 overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full bg-money-sale" style={{ width: percent + '%' }} />
        </div>
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span>
            {percent.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}% {incoming ? 'recebido' : 'pago'}
          </span>
          {remaining > 0 ? (
            <span>Restam {formatBRL(remaining)} para finalizar</span>
          ) : (
            <span className="flex items-center gap-1 font-medium text-money-profit">
              <CheckCircle2 className="size-3" aria-hidden />
              Quitado
            </span>
          )}
        </div>
      </div>
      {installments.length === 0 ? (
        <Empty>Não há parcelas ativas. Consulte os registros na aba Histórico.</Empty>
      ) : (
        <div className="border border-border bg-card">
          <table className="w-full text-left text-sm max-sm:block">
            <thead className="bg-muted/50 text-[10px] uppercase tracking-wide text-muted-foreground max-sm:sr-only">
              <tr>
                {['#', 'Descrição', 'Data', 'Situação', 'Valor'].map((label) => (
                  <th key={label} className="px-3 py-2 font-semibold last:text-right">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border max-sm:block">
              {installments.map((part) => (
                <tr
                  key={part.id}
                  aria-current={part.current || undefined}
                  className="align-top aria-[current=true]:bg-money-sale/5 max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:gap-2 max-sm:p-3 [&>td]:min-w-0 sm:[&>td]:px-3 sm:[&>td]:py-2"
                >
                  <td className="text-xs text-muted-foreground">
                    <span className="sm:hidden">Parcela </span>
                    {part.installment_number}/{part.total_installments}
                  </td>
                  <td className="max-sm:col-span-2 max-sm:row-start-2">
                    <p className={'wrap-anywhere' + (part.current ? ' font-semibold' : '')}>{part.description}</p>
                    {part.current && (
                      <span className="mt-1 inline-block border border-border px-1 text-[10px] font-medium">
                        Esta transação
                      </span>
                    )}
                  </td>
                  <td className="text-xs tabular-nums">
                    <span className="sm:hidden">Venc. </span>
                    {formatDate(part.due_date)}
                    {part.lastPayment && <div className="text-muted-foreground">Baixa: {formatDate(part.lastPayment)}</div>}
                  </td>
                  <td className="max-sm:col-start-2 max-sm:row-start-1 max-sm:text-right">
                    <InstallmentStatus part={part} today={today} />
                  </td>
                  <td className="text-right font-medium tabular-nums">
                    {formatBRL(part.original_value)}
                    {part.added_value > 0 && (
                      <p className="text-xs font-normal text-muted-foreground">
                        Inclui {formatBRL(part.added_value)} de acréscimo
                      </p>
                    )}
                    {part.adjusted_value > 0 && (
                      <p className="text-xs font-normal text-muted-foreground">
                        Abatimento {formatBRL(part.adjusted_value)}
                      </p>
                    )}
                    {part.balance > 0 && part.balance !== part.original_value && (
                      <p className="text-xs font-normal text-amber-300">Saldo {formatBRL(part.balance)}</p>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
