'use client';
// Status do pedido (na ficha e na lista) e ações da lista, com a entrada no estoque liberada só com status de recebido.
import { useState, useTransition } from 'react';
import { useDialog } from '@/components/ui/responsive-dialog';
import { ChevronDown, PackageCheck } from 'lucide-react';
import { toast } from 'sonner';
import { setPurchaseStatusAction, stockPurchaseAction } from '@/app/actions/purchases';
import type { PurchaseStatus } from '@/lib/domain/purchase-statuses';
import { formatBRL } from '@/lib/format';
import { Alert, Badge, Card } from '@/components/ui/layout';
import { Modal } from '@/components/ui/modal';
import { RecordActions } from '@/components/app/record-actions';
import { Button } from '@/components/ui/button';
import { SelectField } from '@/components/ui/form';

const OFFLINE = 'Sem conexão. Atualize a tela e confira antes de tentar de novo.';

export interface PurchasePanelProps {
  id: string;
  status: string;
  statuses: PurchaseStatus[];
}

type StatusProps = Pick<PurchasePanelProps, 'status' | 'statuses'>;

function StatusField({ status, statuses, pending, onChange }: StatusProps & { pending: boolean; onChange: (next: string) => void }) {
  const [cancel, setCancel] = useState<string | null>(null);
  const stage = statuses.find((s) => s.code === status)?.stage;
  return (
    <>
      <SelectField
        label="Status do pedido"
        value={status}
        disabled={pending}
        onChange={(next) => {
          setCancel(null);
          if (stage !== 'cancelado' && statuses.find((s) => s.code === next)?.stage === 'cancelado') setCancel(next);
          else onChange(next);
        }}
        options={statuses.filter((s) => s.active || s.code === status).map((s) => ({ value: s.code, label: s.name, swatch: s.color }))}
      />
      {pending && <p className="text-sm text-slate-400" role="status">Salvando…</p>}
      {cancel && (
        <Card className="space-y-3 border-rose-500/30">
          <p className="text-base text-slate-200">Cancelar este pedido? Ele continua na lista, e você pode reabrir escolhendo outro status.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" onClick={() => setCancel(null)}>Voltar</Button>
            <Button variant="danger" disabled={pending} onClick={() => { setCancel(null); onChange(cancel); }}>Cancelar pedido</Button>
          </div>
        </Card>
      )}
    </>
  );
}

export function PurchaseStatusButton({ id, number, status, statuses }: StatusProps & { id: string; number: number }) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const current = statuses.find((s) => s.code === status);
  const change = (next: string) => startTransition(async () => {
    setError(null);
    try {
      const result = await setPurchaseStatusAction(id, next);
      if (!result.ok) return setError(result.error);
      setOpen(false);
      toast.success(`Status do pedido ${number} atualizado.`);
    } catch {
      setError(OFFLINE);
    }
  });
  return (
    <>
      <button
        type="button"
        aria-label={`Alterar status do pedido ${number}, ${current?.name ?? status}`}
        aria-haspopup="dialog"
        className="relative z-1 inline-flex min-h-11 items-center rounded-xl hover:brightness-125"
        onClick={() => { setError(null); setOpen(true); }}
      >
        <Badge color={current?.color}>{current?.name ?? status}<ChevronDown aria-hidden className="ml-1 size-4 shrink-0" /></Badge>
      </button>
      {open && (
        <Modal title={`Alterar status do pedido ${number}`} busy={pending} onClose={() => setOpen(false)}>
          <div className="space-y-3" aria-busy={pending}>
            <StatusField status={status} statuses={statuses} pending={pending} onChange={change} />
            {error && <Alert>{error}</Alert>}
          </div>
        </Modal>
      )}
    </>
  );
}

/** Menu do pedido na lista. `stock` vem só nos pedidos recebidos que ainda não entraram no estoque. */
export function PurchaseActions({ id, number, cost, editable, stocked, stock }: {
  id: string;
  number: number;
  cost: number;
  editable: boolean;
  stocked: boolean;
  stock?: { units: number; withoutTax: number; national: boolean };
}) {
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const enter = () => startTransition(async () => {
    setError(null);
    try {
      const res = await stockPurchaseAction(id);
      if (!res.ok) return setError(res.error);
      setConfirming(false);
      toast.success(`Pedido ${number} entrou no estoque.`);
    } catch {
      setError(OFFLINE);
    }
  });

  return (
    <>
      <RecordActions
        kind="purchases"
        recordId={id}
        name={`Pedido ${number} · ${formatBRL(cost)}`}
        blocked={stocked ? 'Este pedido já deu entrada no estoque e não pode ser excluído.' : undefined}
        links={[{ label: 'Editar', href: `/app/compras/${id}`, disabled: !editable }]}
        actions={stock && [{
          label: 'Dar entrada no estoque',
          icon: <PackageCheck className="size-4" aria-hidden />,
          onSelect: () => { setError(null); setConfirming(true); },
        }]}
      />
      {confirming && stock && (
        <Modal title={`Dar entrada no pedido ${number}?`} alertDescriptionId={`entrada-${id}`} busy={pending} onClose={() => setConfirming(false)}>
          <div className="space-y-4">
            <p id={`entrada-${id}`} className="text-base text-slate-200">Vão entrar no estoque <strong>{stock.units === 1 ? '1 unidade' : `${stock.units} unidades`}</strong>, com custo total de <strong>{formatBRL(cost)}</strong>. Depois disso, o pedido não pode mais ser alterado.</p>
            {stock.withoutTax > 0 && !stock.national ? <Alert tone="warning">{stock.withoutTax === 1 ? '1 unidade está' : `${stock.withoutTax} unidades estão`} sem taxa de importação. Se houve cobrança, preencha no pedido e salve antes.</Alert> : null}
            {error ? <Alert>{error}</Alert> : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="ghost" disabled={pending} onClick={() => setConfirming(false)}>Voltar</Button>
              <Button loading={pending} onClick={enter}>Confirmar entrada</Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

export function PurchasePanel({ id, status, statuses }: PurchasePanelProps) {
  const dialog = useDialog();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const change = (next: string) => startTransition(async () => {
    setError(null);
    try {
      const res = await setPurchaseStatusAction(id, next);
      if (!res.ok) setError(res.error);
    } catch {
      setError(OFFLINE);
    }
    dialog.refresh();
  });
  const stage = statuses.find((s) => s.code === status)?.stage;
  const received = statuses.find((s) => s.active && s.stage === 'recebido');

  return (
    <div aria-busy={pending} className="space-y-4">
      <StatusField status={status} statuses={statuses} pending={pending} onChange={change} />
      {stage === 'aberto' && received ? <p className="text-sm text-slate-400">Quando o pedido chegar, marque como {received.name} para liberar a entrada no estoque nas ações da lista de compras.</p> : null}
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}
