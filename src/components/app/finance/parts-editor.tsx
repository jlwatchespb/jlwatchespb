'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { AlertTriangle, CalendarArrowDown, CalendarClock, CheckCircle2, Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { financeCommand } from '@/app/actions/finance';
import type { TransactionRow } from '@/lib/domain/finance';
import type { ScheduledPart } from '@/lib/domain/transaction-activity';
import { todayISO } from '@/lib/domain/loan-plan';
import {
  MAX_PARTS,
  addPart,
  checkPlan,
  monthlyFrom,
  planPayload,
  planTotal,
  scaleTo,
  splitEvenly,
  type PlanPart,
} from '@/lib/finance/installment-plan';
import { formatBRL, moneyInputValue, parseMoneyInput } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { MoneyField, TextField } from '@/components/ui/form';
import { Alert } from '@/components/ui/layout';
import { Toggle, flatButton } from './transaction-layout';

/** Uma linha por parcela: vencimento, valor, repetir a data mês a mês nas seguintes e remover. */
function PartsList({
  parts,
  onChange,
  onRemove,
  lockAmounts,
}: {
  parts: PlanPart[];
  onChange: (parts: PlanPart[]) => void;
  onRemove: (index: number) => void;
  lockAmounts?: boolean;
}) {
  const today = todayISO();
  const update = (index: number, value: Partial<PlanPart>) =>
    onChange(parts.map((part, i) => (i === index ? { ...part, ...value } : part)));
  return (
    <ol className="space-y-2">
      {parts.map((part, index) => (
        <li key={part.key} className="border border-border bg-muted/20 p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">
              {index + 1}ª parcela de {parts.length}
            </span>
            <span className="ml-auto flex items-center gap-1">
              {index < parts.length - 1 && (
                <button
                  type="button"
                  className="inline-flex h-11 items-center gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50 sm:h-7"
                  aria-label={`Mensal daqui: repetir a data da ${index + 1}ª parcela nas seguintes`}
                  title="Copia este vencimento para as parcelas de baixo, uma por mês."
                  disabled={!part.due}
                  onClick={() => onChange(monthlyFrom(parts, index))}
                >
                  <CalendarArrowDown className="size-3.5" aria-hidden />
                  Mensal daqui
                </button>
              )}
              {parts.length > 1 && (
                <button
                  type="button"
                  className="flex size-11 shrink-0 items-center justify-center border border-rose-500/50 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 sm:size-7"
                  aria-label={`Remover ${index + 1}ª parcela`}
                  title={`Remover ${index + 1}ª parcela`}
                  onClick={() => onRemove(index)}
                >
                  <Minus className="size-3.5" aria-hidden />
                </button>
              )}
            </span>
          </div>
          <div className="grid items-start gap-3 sm:grid-cols-2 [&>*]:min-w-0">
            <DateField
              label={`Vencimento da ${index + 1}ª`}
              required
              value={part.due}
              onChange={(due) => update(index, { due })}
              hint={part.due && part.due < today ? 'Vencida: a parcela já nasce em atraso.' : undefined}
            />
            <fieldset disabled={lockAmounts} className="min-w-0 disabled:opacity-70">
              <MoneyField
                label={`Valor da ${index + 1}ª`}
                required
                value={part.amount}
                onChange={(amount) => update(index, { amount })}
              />
            </fieldset>
          </div>
        </li>
      ))}
    </ol>
  );
}

function PlanStatus({ parts, total }: { parts: PlanPart[]; total: number | null }) {
  const { problem } = checkPlan(parts, total);
  return (
    <div
      role="status"
      className={
        'flex flex-wrap items-center justify-between gap-2 border px-3 py-2 text-xs ' +
        (problem ? 'border-rose-500/40 bg-rose-500/10 text-rose-300' : 'border-border bg-muted/20 text-muted-foreground')
      }
    >
      <span className="flex items-center gap-2">
        {problem ? (
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
        ) : (
          <CheckCircle2 className="size-3.5 shrink-0 text-money-profit" aria-hidden />
        )}
        {problem ?? 'A soma das parcelas confere.'}
      </span>
      <span className="tabular-nums">
        {formatBRL(planTotal(parts))} de {formatBRL(total)}
      </span>
    </div>
  );
}

const addButton = flatButton + ' w-max';

/** Parcelas do lançamento novo. Com “Parcelas iguais”, os valores seguem o total. */
export function InstallmentPlan({
  parts,
  total,
  equal,
  net,
  onEqualChange,
  onChange,
}: {
  parts: PlanPart[];
  total: number | null;
  equal: boolean;
  /** Líquido a receber, quando há taxa ou desconto. */
  net?: number;
  onEqualChange: (equal: boolean) => void;
  onChange: (parts: PlanPart[]) => void;
}) {
  return (
    <div className="col-span-full space-y-3 border border-border bg-background p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Parcelas do lançamento</p>
          <p className="text-xs text-muted-foreground">Desligue “Parcelas iguais” para dar um valor a cada uma.</p>
        </div>
        <Toggle bare label="Parcelas iguais" value={equal} onChange={onEqualChange} />
      </div>
      <PartsList
        parts={parts}
        lockAmounts={equal}
        onChange={onChange}
        onRemove={(index) => onChange(parts.filter((_, i) => i !== index))}
      />
      <button
        type="button"
        className={addButton}
        disabled={parts.length >= MAX_PARTS}
        onClick={() => onChange(addPart(parts))}
      >
        <Plus className="size-3.5" aria-hidden /> Adicionar parcela
      </button>
      <PlanStatus parts={parts} total={total} />
      {net !== undefined && net > 0 && (
        <p className="text-xs text-muted-foreground">
          Com o desconto, o total a receber fica em {formatBRL(net)}. Cada parcela leva a sua parte.
        </p>
      )}
    </div>
  );
}

/** Refaz o que está em aberto: quantidade, vencimentos e, fora da venda, o total. O que já foi baixado não muda. */
export function ReparcelEditor({
  schedule,
  row,
  onClose,
  onSaved,
}: {
  schedule: ScheduledPart[];
  row: TransactionRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const own = schedule.filter((part) => part.own);
  const open = own.filter((part) => part.open);
  const held = own.filter((part) => part.balance > 0 && !part.open).length;
  const original = useMemo(
    () => open.map((part, key): PlanPart => ({ key, due: part.due_date, amount: moneyInputValue(part.balance) })),
    // As parcelas não mudam enquanto o editor está aberto
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );
  const previous = planTotal(original);
  const locked = !row.entry_id;
  const [requestId] = useState(() => crypto.randomUUID());
  const [parts, setParts] = useState(original);
  const [target, setTarget] = useState(moneyInputValue(previous));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = locked ? previous : parseMoneyInput(target);
  const problem = checkPlan(parts, total).problem;
  const changed = JSON.stringify(planPayload(parts)) !== JSON.stringify(planPayload(original));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (problem) return setError(problem);
    setBusy(true);
    setError('');
    try {
      const res = await financeCommand({
        action: 'reparcel',
        request_id: requestId,
        row_id: row.id,
        revision: row.revision,
        previous_date: row.date,
        previous_amount: row.amount,
        previous_total: previous,
        reason: reason.trim() || null,
        parts: planPayload(parts),
      });
      if (!res.result) return setError(res.error || 'Não foi possível salvar.');
      toast.success('Parcelamento atualizado.');
      onSaved();
    } catch {
      setError('Falha na conexão. Tente novamente sem fechar a janela.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="flex flex-col gap-3 border border-dashed border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p className="flex items-start gap-2">
          <CalendarClock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            {locked
              ? 'O que falta pagar não muda, só em quantas vezes e para quando.'
              : 'Você pode mudar o total, a quantidade e os vencimentos. Mexer no total redistribui entre as parcelas, mantendo a proporção.'}{' '}
            O que já foi baixado fica como está.
            {held > 0 &&
              (held === 1
                ? ' Uma parcela tem acréscimo ou desconto e não entra; remova o ajuste para incluí-la.'
                : ` ${held} parcelas têm acréscimo ou desconto e não entram; remova os ajustes para incluí-las.`)}
          </span>
        </p>
        <button type="button" className={flatButton} disabled={busy} onClick={() => setParts(splitEvenly(parts, total))}>
          Distribuir igualmente
        </button>
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-4">
        {!locked && (
          <div className="grid items-end gap-3 border border-border bg-card p-3 sm:grid-cols-[14rem_1fr]">
            <MoneyField
              label="Total a reparcelar"
              required
              value={target}
              onChange={(value) => {
                setTarget(value);
                const next = parseMoneyInput(value);
                if (next) setParts(scaleTo(parts, next));
              }}
            />
            <p className="text-xs text-muted-foreground sm:pb-2">
              {total === previous
                ? 'Era isto que estava em aberto.'
                : `Estava em ${formatBRL(previous)}. A mudança fica registrada no histórico.`}
            </p>
          </div>
        )}
        <PartsList
          parts={parts}
          onChange={(next) => {
            setParts(next);
            // Fora da venda, quem manda é a soma do que foi digitado
            if (!locked && next.every((part) => parseMoneyInput(part.amount))) setTarget(moneyInputValue(planTotal(next)));
          }}
          onRemove={(index) =>
            setParts(
              splitEvenly(
                parts.filter((_, i) => i !== index),
                total
              )
            )
          }
        />
        <button
          type="button"
          className={flatButton + ' w-full'}
          disabled={parts.length >= MAX_PARTS}
          onClick={() => setParts(splitEvenly(addPart(parts), total))}
        >
          <Plus className="size-3.5" aria-hidden /> Adicionar parcela
        </button>
        <PlanStatus parts={parts} total={total} />
        <TextField
          label="Motivo do reparcelamento"
          placeholder="Ex.: cliente pediu para dividir em mais vezes"
          maxLength={200}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          hint="Fica no histórico, junto com quem alterou."
        />
      </fieldset>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className={flatButton + ' mr-auto'}
          disabled={busy || !changed}
          onClick={() => {
            setParts(original);
            setTarget(moneyInputValue(previous));
          }}
        >
          Restaurar
        </button>
        <button type="button" className={flatButton} disabled={busy} onClick={onClose}>
          Voltar
        </button>
        <Button
          type="submit"
          size="sm"
          className="min-h-11! rounded-none! text-xs! sm:min-h-9!"
          loading={busy}
          disabled={!changed || Boolean(problem)}
        >
          Salvar parcelamento
        </Button>
      </div>
    </form>
  );
}
