'use client';

import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { financeCommand } from '@/app/actions/finance';
import type { TransactionRow } from '@/lib/domain/finance';
import type { ScheduledPart } from '@/lib/domain/transaction-activity';
import { distributeAmountAcrossInstallments } from '@/lib/finance/installment-schedule';
import { formatBRL, moneyInputValue, parseMoneyInput } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { MoneyField } from '@/components/ui/form';
import { Alert } from '@/components/ui/layout';
import { flatButton } from './transaction-layout';

const toCents = (value: number | null) => Math.round((value ?? 0) * 100);

/** Muda valores e vencimentos das parcelas sem baixa. A soma em aberto não muda. */
export function InstallmentsEditor({
  parts,
  row,
  onClose,
  onSaved,
}: {
  parts: ScheduledPart[];
  row: TransactionRow;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [items, setItems] = useState(() =>
    parts.map((part) => ({ part, amount: moneyInputValue(part.original_value), due: part.due_date }))
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const total = parts.reduce((sum, part) => sum + toCents(part.original_value), 0);
  const difference = total - items.reduce((sum, item) => sum + toCents(parseMoneyInput(item.amount)), 0);
  const changed = items.some(
    ({ part, amount, due }) => due !== part.due_date || toCents(parseMoneyInput(amount)) !== toCents(part.original_value)
  );

  function update(index: number, value: { amount?: string; due?: string }) {
    setError('');
    setItems((list) => list.map((item, i) => (i === index ? { ...item, ...value } : item)));
  }
  function splitEvenly() {
    const amounts = distributeAmountAcrossInstallments(total / 100, items.length);
    setError('');
    setItems((list) => list.map((item, i) => ({ ...item, amount: moneyInputValue(amounts[i]) })));
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (items.some((item) => !item.due || toCents(parseMoneyInput(item.amount)) <= 0))
      return setError('Informe o valor e o vencimento de cada parcela.');
    if (difference) return setError('A soma das parcelas deve continuar em ' + formatBRL(total / 100) + '.');
    setBusy(true);
    setError('');
    try {
      const res = await financeCommand({
        action: 'redistribute',
        request_id: requestId,
        row_id: row.id,
        revision: row.revision,
        previous_date: row.date,
        previous_amount: row.amount,
        parts: items.map(({ part, amount, due }) => ({
          id: part.id,
          amount: parseMoneyInput(amount),
          due,
          previous: part.original_value,
          previous_due: part.due_date,
        })),
      });
      if (!res.result) return setError(res.error || 'Não foi possível salvar.');
      toast.success('Parcelas atualizadas.');
      onSaved();
    } catch {
      setError('Falha na conexão. Tente novamente sem fechar a janela.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">Ajustar parcelas</h3>
        <p className="text-xs text-muted-foreground">
          Valores e vencimentos do que ainda não teve baixa. A soma continua em <b>{formatBRL(total / 100)}</b>.
        </p>
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-2">
        {items.map(({ part, amount, due }, index) => (
          <div
            key={part.id}
            className="grid items-start gap-4 border border-border bg-card p-3 sm:grid-cols-[1fr_12rem_14rem] [&>*]:min-w-0"
          >
            <div className="self-center">
              <p className="text-xs text-muted-foreground">
                Parcela {part.installment_number}/{part.total_installments}
              </p>
              <p className="truncate text-sm font-medium">{part.description}</p>
            </div>
            <DateField label="Vencimento" required value={due} onChange={(v) => update(index, { due: v })} />
            <MoneyField label="Valor" required value={amount} onChange={(v) => update(index, { amount: v })} />
          </div>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2 border border-border bg-card px-3 py-2 text-xs">
        <span>Valor total: {formatBRL(total / 100)}</span>
        <span role="status" className={difference ? 'font-medium text-rose-300' : undefined}>
          {difference
            ? (difference > 0 ? 'Falta distribuir ' : 'Passou do total em ') + formatBRL(Math.abs(difference) / 100)
            : 'Soma das parcelas confere'}
        </span>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        {items.length > 1 && (
          <button type="button" className={flatButton + ' mr-auto'} disabled={busy} onClick={splitEvenly}>
            Dividir igualmente
          </button>
        )}
        <button type="button" className={flatButton} disabled={busy} onClick={onClose}>
          Voltar
        </button>
        <Button
          type="submit"
          size="sm"
          className="min-h-11! rounded-none! text-xs! sm:min-h-9!"
          loading={busy}
          disabled={!changed || difference !== 0}
        >
          Salvar parcelas
        </Button>
      </div>
    </form>
  );
}
