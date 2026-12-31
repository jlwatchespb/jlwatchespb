'use client';

import { useState, type FormEvent } from 'react';
import { ListChecks, Loader2, MinusCircle, Percent, PlusCircle, SlidersHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { financeCommand } from '@/app/actions/finance';
import type { FinanceData, TransactionRow } from '@/lib/domain/finance';
import {
  adjustmentKinds,
  composition,
  formatPercent,
  type AdjustmentKind,
  type AdjustmentLine,
} from '@/lib/domain/finance-adjustments';
import type { TransactionActivity } from '@/lib/domain/transaction-activity';
import { formatBRL, formatDate, parseMoneyInput, parsePercentInput } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/layout';
import { MoneyField, SelectField, TextField } from '@/components/ui/form';
import { Card, Empty, fieldPairs } from './transaction-layout';

function Total({ label, value, sign, strong }: { label: string; value: number; sign?: '+' | '−'; strong?: boolean }) {
  return (
    <div className={'flex items-center justify-between gap-3 py-1 text-sm ' + (strong ? 'font-semibold' : '')}>
      <dt className={strong ? '' : 'text-muted-foreground'}>{label}</dt>
      <dd
        className={
          'tabular-nums ' +
          (sign === '+' ? 'text-money-profit' : sign === '−' ? 'text-rose-300' : strong ? '' : 'text-muted-foreground')
        }
      >
        {sign && sign + ' '}
        {formatBRL(value)}
      </dd>
    </div>
  );
}

function lineDetail(line: AdjustmentLine, data: FinanceData) {
  const brand = line.brand_id && data.brands.find((b) => b.id === line.brand_id)?.name;
  return [
    brand && `${brand} ${line.card_installments}x`,
    line.mode === 'percent' ? formatPercent(line.informed) : 'Valor fixo',
    formatDate(line.created_at),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Do valor de face ao que passa pela conta. Cada linha grava na hora, sem o “Salvar alterações”. */
export function AdjustmentsTab({
  row,
  data,
  activity,
  readOnly,
  dirty,
  onAdjusted,
}: {
  row: TransactionRow;
  data: FinanceData;
  activity: TransactionActivity;
  readOnly: boolean;
  /** Há alterações na aba Detalhes ainda não salvas. */
  dirty: boolean;
  /** Recebe a linha atualizada; na baixa, o desconto gera outro movimento, com outro id. */
  onAdjusted: (id: string) => Promise<void>;
}) {
  const [kind, setKind] = useState<AdjustmentKind | ''>('');
  const [mode, setMode] = useState<AdjustmentLine['mode']>('fixed');
  const [value, setValue] = useState('');
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const outgoing = row.direction === 'OUT';
  const parts = activity.schedule?.installments.filter((part) => part.own && part.current) ?? [];
  const sum = composition(row, parts);
  const editable = !readOnly && row.status !== 'reversal' && row.status !== 'reversed';
  const kinds = Object.entries(adjustmentKinds)
    .filter(([id, { addition }]) => !(addition && row.realized) && !(id === 'fee' && outgoing))
    .map(([id, { label, addition }]) => ({ value: id, label: (addition ? '+ ' : '− ') + label }));

  async function send(command: Record<string, unknown>, done: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await financeCommand({
        ...command,
        request_id: requestId,
        row_id: row.id,
        revision: row.revision,
        previous_date: row.date,
        previous_amount: row.amount,
      });
      if (!res.result) return setError(res.error || 'Não foi possível salvar.');
      setRequestId(crypto.randomUUID());
      setValue('');
      toast.success(done);
      await onAdjusted(res.result.id);
    } catch {
      setError('Falha na conexão. Tente novamente sem fechar a janela.');
    } finally {
      setBusy(false);
    }
  }
  function add(e: FormEvent) {
    e.preventDefault();
    const informed = mode === 'percent' ? parsePercentInput(value) : parseMoneyInput(value);
    if (!kind) return setError('Escolha o tipo do ajuste.');
    if (!informed) return setError('Informe um valor maior que zero.');
    void send({ action: 'adjust', kind, mode, value: informed }, 'Ajuste lançado.');
  }

  return (
    <>
      <Card icon={Percent} title="Composição do valor">
        <dl>
          <Total label="Valor de face" value={sum.face} />
          {sum.added > 0 && <Total label="Acréscimos" value={sum.added} sign="+" />}
          <Total label="Valor cobrado" value={sum.charged} strong />
          {sum.discounts > 0 && <Total label="Descontos" value={sum.discounts} sign="−" />}
          {sum.paid > 0 && <Total label={row.realized ? 'Outras baixas' : 'Já baixado'} value={sum.paid} sign="−" />}
          {sum.open > 0 && <Total label="Continua em aberto" value={sum.open} sign="−" />}
          <div className="mt-1 border-t border-border pt-1">
            <Total
              label={
                row.realized ? (outgoing ? 'Sai da conta' : 'Entra na conta') : outgoing ? 'Falta pagar' : 'Falta receber'
              }
              value={sum.net}
              strong
            />
          </div>
        </dl>
      </Card>
      <Card icon={ListChecks} title="Lançamentos">
        {activity.adjustments.length === 0 ? (
          <Empty>Nenhum acréscimo ou desconto lançado {row.realized ? 'neste pagamento' : 'nesta parcela'}.</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {activity.adjustments.map((line) => {
              const { label, addition } = adjustmentKinds[line.kind];
              const Icon = addition ? PlusCircle : MinusCircle;
              const color = addition ? 'text-money-profit' : 'text-rose-300';
              return (
                <li key={line.id} className="flex items-center gap-3 py-2">
                  <Icon className={'size-4 shrink-0 ' + color} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{label}</p>
                    <p className="text-xs text-muted-foreground">
                      {lineDetail(line, data)}
                      {!line.removable && ' · Lançado na parcela, antes da baixa'}
                    </p>
                  </div>
                  <span className={'text-sm font-semibold tabular-nums ' + color}>
                    {addition ? '+ ' : '− '}
                    {formatBRL(line.amount)}
                  </span>
                  {editable && line.removable && (
                    <button
                      type="button"
                      className="flex size-11 shrink-0 items-center justify-center text-muted-foreground hover:text-rose-300 disabled:opacity-50 sm:size-7"
                      aria-label={'Remover ' + label}
                      disabled={busy || dirty}
                      onClick={() => void send({ action: 'unadjust', line_id: line.id }, 'Ajuste removido.')}
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {editable && (
        <Card icon={SlidersHorizontal} title="Lançar ajuste">
          {row.realized && (
            <p className="mb-3 text-xs text-muted-foreground">
              Esta transação já foi baixada, então só é possível lançar desconto. O movimento é refeito pelo valor líquido,
              na mesma data e conta.
            </p>
          )}
          {dirty ? (
            <p className="text-xs text-amber-300">Salve as alterações da aba Detalhes antes de lançar ou remover ajustes.</p>
          ) : (
            <form onSubmit={add} className="space-y-3">
              <fieldset disabled={busy} className={fieldPairs}>
                <SelectField
                  label="Tipo de ajuste"
                  required
                  value={kind}
                  options={kinds}
                  onChange={(v) => setKind(v as AdjustmentKind)}
                />
                <SelectField
                  label="Modo"
                  value={mode}
                  options={[
                    { value: 'fixed', label: 'Em reais' },
                    { value: 'percent', label: 'Percentual' },
                  ]}
                  onChange={(v) => {
                    setMode(v as AdjustmentLine['mode']);
                    setValue('');
                  }}
                />
                {mode === 'fixed' ? (
                  <MoneyField label="Valor do ajuste" required value={value} onChange={setValue} />
                ) : (
                  <TextField
                    label="Percentual"
                    required
                    inputMode="decimal"
                    placeholder="10"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    hint={`Incide sobre ${row.realized ? 'o valor cobrado' : 'o valor de face'} (${formatBRL(row.realized ? row.gross_amount : sum.face)}), não sobre o acumulado.`}
                  />
                )}
              </fieldset>
              <div className="flex justify-end">
                <Button type="submit" size="sm" className="min-h-11! rounded-none! text-xs! sm:min-h-9!" disabled={busy}>
                  {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                  Lançar
                </Button>
              </div>
            </form>
          )}
        </Card>
      )}
      {error && <Alert>{error}</Alert>}
    </>
  );
}
