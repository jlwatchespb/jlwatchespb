'use client';
// Configurações → Status do pedido: criar, renomear, escolher a cor e o efeito, e desativar.
import { useId, useState, useTransition } from 'react';
import { Check } from 'lucide-react';
import { savePurchaseStatusAction, setPurchaseStatusActiveAction } from '@/app/actions/purchase-statuses';
import { PURCHASE_STAGES, STATUS_COLORS, type PurchaseStage, type PurchaseStatus } from '@/lib/domain/purchase-statuses';
import { DialogFooter, useDialog } from '@/components/ui/responsive-dialog';
import { Button } from '@/components/ui/button';
import { RecordActions } from './record-actions';
import { Choice, TextField } from '@/components/ui/form';
import { Alert, Badge, Card } from '@/components/ui/layout';

const OFFLINE = 'Sem conexão. Atualize a tela e confira antes de tentar de novo.';

const sheetOf = (code: string) => `/app/configuracoes/status/${code}`;

function ColorChoice({ value, onChange }: { value: string; onChange: (color: string) => void }) {
  const id = useId();
  return (
    <fieldset>
      <legend id={id} className="mb-1.5 block text-sm font-medium text-slate-300">Cor</legend>
      <div role="radiogroup" aria-labelledby={id} className="flex flex-wrap gap-1">
        {STATUS_COLORS.map((c) => {
          const selected = c.value === value;
          return (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={c.name}
              title={c.name}
              onClick={() => onChange(c.value)}
              className={`grid size-11 place-items-center rounded-full border-2 ${selected ? 'border-white' : 'border-transparent hover:border-white/40'}`}
            >
              <span className="grid size-8 place-items-center rounded-full text-black" style={{ background: c.value }}>
                {selected ? <Check className="size-5" strokeWidth={3} aria-hidden /> : null}
              </span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

export function PurchaseStatusCard({ status, first }: { status: PurchaseStatus; first: boolean }) {
  return (
    <Card className="relative">
      <h3 className="flex flex-wrap items-center gap-2 min-h-8 pr-11 wrap-anywhere">
        <Badge color={status.color}>{status.name}</Badge> {!status.active && <Badge>Desativado</Badge>}
      </h3>
      <p className="mt-2 text-sm text-slate-400">
        {PURCHASE_STAGES.find((s) => s.value === status.stage)?.description}
        {first ? ' · todo pedido novo começa aqui' : ''}
      </p>
      <div className="absolute right-2 top-2">
        <RecordActions kind="purchase_statuses" recordId={status.code} name={status.name} links={[{ label: 'Editar', href: sheetOf(status.code) }]} />
      </div>
    </Card>
  );
}

export function PurchaseStatusEditor({ status }: { status?: PurchaseStatus }) {
  const { onSaved } = useDialog();
  const [name, setName] = useState(status?.name ?? '');
  const [color, setColor] = useState(status?.color ?? STATUS_COLORS[0].value);
  const [stage, setStage] = useState<PurchaseStage>(status?.stage ?? 'aberto');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (action: () => Promise<{ ok: true; code?: string } | { ok: false; error: string }>, message: string) =>
    startTransition(async () => {
      setError(null);
      try {
        const res = await action();
        if (res.ok) onSaved(message, sheetOf(res.code ?? status!.code));
        else setError(res.error);
      } catch {
        setError(OFFLINE);
      }
    });

  return (
    <form
      id="status-form"
      noValidate
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => savePurchaseStatusAction({ name, color, stage }, status?.code), `Status “${name.trim()}” salvo.`);
      }}
    >
      <TextField label="Nome do status" required maxLength={40} autoComplete="off" placeholder="Aguardando pagamento" value={name} onChange={(e) => setName(e.target.value)} />
      <ColorChoice value={color} onChange={setColor} />
      <p className="flex flex-wrap items-center gap-2 text-sm text-slate-400">
        Na lista de pedidos: <Badge color={color}>{name.trim() || 'Nome do status'}</Badge>
      </p>
      <Choice label="O que ele faz no pedido" columns={1} value={stage} onChange={setStage} options={PURCHASE_STAGES.map((s) => ({ ...s }))} />
      {status ? (
        <Button variant="secondary" disabled={pending} onClick={() => run(() => setPurchaseStatusActiveAction(status.code, !status.active), status.active ? 'Status desativado.' : 'Status ativado.')}>
          {status.active ? 'Desativar' : 'Ativar'} {status.name}
        </Button>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      <DialogFooter>
        <Button form="status-form" type="submit" loading={pending}>
          {pending ? 'Salvando…' : status ? 'Salvar status' : 'Cadastrar status'}
        </Button>
      </DialogFooter>
    </form>
  );
}
