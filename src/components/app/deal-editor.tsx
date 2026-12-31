'use client';

import { useId, useState, useTransition } from 'react';
import { editDealDetailsAction } from '@/app/actions/deals';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { TextAreaField } from '@/components/ui/form';
import { Alert, Card, Row } from '@/components/ui/layout';
import { DialogFooter, DialogHeader, useDialog } from '@/components/ui/responsive-dialog';
import type { DealCardView } from '@/lib/domain/app-data';
import { formatBRL } from '@/lib/format';

export function DealEditor({ deal, today }: { deal: DealCardView; today: string }) {
  const form = useId();
  const { onSaved } = useDialog();
  const [date, setDate] = useState(deal.date);
  const [notes, setNotes] = useState(deal.notes ?? '');
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const type = deal.typeLabel.toLocaleLowerCase('pt-BR');
  const changed = date !== deal.date || notes !== (deal.notes ?? '');

  function save() {
    if (pending || !changed) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await editDealDetailsAction(deal.id, deal.updatedAt, date, notes);
        if (result.error) setError(result.error);
        else onSaved(`${deal.typeLabel} atualizada.`);
      } catch {
        setError('Não foi possível confirmar a alteração. Reabra a ficha para conferir.');
      }
    });
  }

  return (
    <>
      <DialogHeader title={`Editar ${type}`} subtitle={deal.title} />
      <form id={form} className="space-y-5" aria-busy={pending} onSubmit={(event) => { event.preventDefault(); save(); }}>
        <Card>
          <Row label="Cliente" value={deal.customerName} />
          <Row label="Mercadoria" value={deal.title} />
          <Row label="Total" value={formatBRL(deal.totalValue)} strong />
        </Card>
        <DateField label={`Data da ${type}`} value={date} onChange={setDate} max={today} required
          hint="A mudança de data não altera os pagamentos nem os vencimentos das parcelas." />
        <TextAreaField label="Observações" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} />
        {error && <Alert>{error}</Alert>}
      </form>
      <DialogFooter>
        <Button form={form} type="submit" loading={pending} disabled={!changed || !date}>Salvar alterações</Button>
      </DialogFooter>
    </>
  );
}
