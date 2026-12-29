'use client';
// Status do pedido e entrada no estoque (liberada só quando o pedido está concluído).
import { useState, useTransition } from 'react';
import { useDialog } from '@/components/ui/responsive-dialog';
import { PackageCheck } from 'lucide-react';
import { setPurchaseStatusAction, stockPurchaseAction } from '@/app/actions/purchases';
import { PURCHASE_STATUSES, type PurchaseStatus } from '@/lib/domain/purchases';
import { formatBRL } from '@/lib/format';
import { Alert, Card } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/form';

const OFFLINE = 'Sem conexão. Atualize a tela e confira antes de tentar de novo.';

export interface PurchasePanelProps {
  id: string;
  status: PurchaseStatus;
  units: number;
  cost: number;
  withoutTax: number;
  national: boolean;
}

/** `unsaved`: há alterações na tela que ainda não estão no pedido; a entrada usaria os valores antigos e travaria o pedido. */
export function PurchasePanel({ id, status, units, cost, withoutTax, national, unsaved = false }: PurchasePanelProps & { unsaved?: boolean }) {
  const dialog = useDialog();
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<'stock' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = (action: () => Promise<{ ok: true } | { ok: false; error: string }>) => startTransition(async () => {
    setError(null);
    try {
      const res = await action();
      if (!res.ok) setError(res.error);
    } catch {
      setError(OFFLINE);
    }
    setConfirming(null);
    dialog.refresh();
  });
  const change = (next: PurchaseStatus) => run(() => setPurchaseStatusAction(id, next));
  const pieces = units === 1 ? '1 unidade' : `${units} unidades`;

  return (
    <div aria-busy={pending} className="space-y-4">
      <Choice
        label="Status do pedido"
        value={status}
        onChange={(next) => {
          if (next === status || pending) return;
          if (next === 'cancelada') setConfirming('cancel');
          else change(next);
        }}
        options={PURCHASE_STATUSES.map((s) => ({ value: s.value, label: s.label }))}
      />
      {pending ? <p className="text-sm text-slate-400" role="status">Salvando…</p> : null}

      {confirming === 'cancel' ? (
        <Card className="space-y-3 border-rose-500/30">
          <p className="text-base text-slate-200">Cancelar este pedido? Ele continua na lista, e você pode reabrir escolhendo outro status.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" onClick={() => setConfirming(null)}>Voltar</Button>
            <Button variant="danger" loading={pending} onClick={() => change('cancelada')}>Cancelar pedido</Button>
          </div>
        </Card>
      ) : null}

      {status === 'concluida' ? (
        <Card className="space-y-3">
          {unsaved ? (
            <p className="text-base text-slate-300">Salve as alterações do pedido para liberar a entrada no estoque.</p>
          ) : confirming === 'stock' ? (
            <>
              <p className="text-base text-slate-200">Vão entrar no estoque <strong>{pieces}</strong>, com custo total de <strong>{formatBRL(cost)}</strong>. Depois disso, o pedido não pode mais ser alterado.</p>
              {withoutTax > 0 && !national ? <Alert tone="warning">{withoutTax === 1 ? '1 unidade está' : `${withoutTax} unidades estão`} sem taxa de importação. Se houve cobrança, preencha no pedido e salve antes.</Alert> : null}
              <div className="grid grid-cols-2 gap-2">
                <Button variant="ghost" onClick={() => setConfirming(null)}>Voltar</Button>
                <Button loading={pending} onClick={() => run(() => stockPurchaseAction(id))}>Confirmar entrada</Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-base text-slate-300">{national ? 'Pedido recebido. Confira os custos e dê entrada.' : 'Pedido recebido. Confira a taxa de importação cobrada e dê entrada.'}</p>
              <Button size="lg" className="w-full" onClick={() => setConfirming('stock')}><PackageCheck className="h-5 w-5" aria-hidden /> Dar entrada no estoque</Button>
            </>
          )}
        </Card>
      ) : status !== 'cancelada' ? <p className="text-sm text-slate-400">Quando o pedido chegar, marque como Concluído para liberar a entrada no estoque.</p> : null}
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}
