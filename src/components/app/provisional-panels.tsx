'use client';
// Avulsos: vincular a um cadastro existente ou transformar em cadastro.
// Vincular não muda valores: só passa negócios, dívidas e pagamentos para o cadastro escolhido.
import { useState, useTransition } from 'react';
import { useDialog } from '@/components/ui/responsive-dialog';
import { Link2, UserCheck } from 'lucide-react';
import { linkProvisionalCustomerAction } from '@/app/actions/customers';
import { confirmProvisionalItemAction, linkProvisionalItemAction, resolveItemCostAction } from '@/app/actions/items';
import type { CustomerOption, ItemOption } from '@/lib/domain/app-data';
import { formatBRL, parseMoneyInput } from '@/lib/format';
import { CustomerSelect } from '@/components/app/selects/customer-select';
import { ProductSelect } from '@/components/app/selects/product-select';
import { Alert } from '@/components/ui/layout';
import { Button, ButtonLink } from '@/components/ui/button';
import { MoneyField, TextField } from '@/components/ui/form';

function Frame({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mb-5 space-y-3 rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4">
      <div>
        <p className="text-lg font-semibold text-amber-100">{title}</p>
        <p className="text-base text-amber-100/80">{text}</p>
      </div>
      {children}
    </section>
  );
}

export function ProvisionalCustomerPanel({ customer, candidates, summary }: { customer: { id: string; name: string }; candidates: CustomerOption[]; summary: { deals: number; receivable: number } }) {
  const dialog = useDialog();
  const [selecting, setSelecting] = useState(false);
  const [target, setTarget] = useState<CustomerOption | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const others = candidates.filter((c) => c.id !== customer.id);

  const link = () =>
    target &&
    startTransition(async () => {
      setError(null);
      const res = await linkProvisionalCustomerAction(customer.id, target.id);
      if (!res.ok) return setError(res.error);
      dialog.onSaved('Vínculo salvo.', `/app/clientes/${res.targetId}`);
    });

  return (
    <Frame title="Cliente avulso" text="Vincule a um cliente que já existe ou transforme em cadastro.">
      {!target ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="secondary" aria-haspopup="dialog" onClick={() => setSelecting(true)} disabled={others.length === 0}>
            <Link2 className="h-5 w-5" aria-hidden /> Vincular a um cliente
          </Button>
          <ButtonLink href={`/app/clientes/${customer.id}/editar?confirmar=1`} variant="secondary">
            <UserCheck className="h-5 w-5" aria-hidden /> Transformar em cliente
          </ButtonLink>
        </div>
      ) : (
        <div className="space-y-3">
          <p className="text-base text-white">
            Passar tudo de <strong>{customer.name}</strong> para <strong>{target.name}</strong>? O avulso deixa de existir.
          </p>
          <p className="text-sm text-amber-100">Este cliente possui {summary.deals} {summary.deals === 1 ? 'venda' : 'vendas'}, {formatBRL(summary.receivable)} a receber.</p>
          {error ? <Alert>{error}</Alert> : null}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" onClick={() => setTarget(null)}>
              Voltar
            </Button>
            <Button onClick={link} loading={pending}>
              Vincular
            </Button>
          </div>
        </div>
      )}
      {selecting ? <CustomerSelect customers={others} allowCreate={false} empty="Nenhum outro cliente cadastrado." onSelect={setTarget} onClose={() => setSelecting(false)} /> : null}
    </Frame>
  );
}

export function ProvisionalItemPanel({ item, stock }: { item: { id: string; name: string }; stock: ItemOption[] }) {
  const dialog = useDialog();
  const [mode, setMode] = useState<'menu' | 'confirm'>('menu');
  const [selecting, setSelecting] = useState(false);
  const [target, setTarget] = useState<ItemOption | null>(null);
  const [name, setName] = useState(item.name);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const link = () =>
    target &&
    startTransition(async () => {
      setError(null);
      const res = await linkProvisionalItemAction(item.id, target.id);
      if (!res.ok) return setError(res.error);
      dialog.onSaved('Vínculo salvo.', `/app/estoque/${res.targetId}`);
    });

  const confirm = () =>
    startTransition(async () => {
      setError(null);
      const res = await confirmProvisionalItemAction(item.id, name);
      if (!res.ok) return setError(res.error);
      setMode('menu');
      dialog.refresh();
    });

  return (
    <Frame title="Mercadoria avulsa" text="Vendida sem estar no estoque. Se ela estava cadastrada com outro nome, vincule; senão, confirme o cadastro.">
      {target ? (
        <div className="space-y-3">
          <p className="text-base text-white">
            A venda passa a ser de <strong>{target.name}</strong> (custo {formatBRL(target.totalCost)}) e o lucro é recalculado.
          </p>
          {error ? <Alert>{error}</Alert> : null}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" onClick={() => setTarget(null)}>
              Voltar
            </Button>
            <Button onClick={link} loading={pending}>
              Vincular
            </Button>
          </div>
        </div>
      ) : mode === 'menu' ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button variant="secondary" aria-haspopup="dialog" onClick={() => setSelecting(true)} disabled={stock.length === 0}>
            <Link2 className="h-5 w-5" aria-hidden /> É uma do estoque
          </Button>
          <Button variant="secondary" onClick={() => setMode('confirm')}>
            <UserCheck className="h-5 w-5" aria-hidden /> Confirmar mercadoria
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <TextField label="Nome da mercadoria" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          {error ? <Alert>{error}</Alert> : null}
          <div className="grid grid-cols-2 gap-2">
            <Button variant="ghost" onClick={() => setMode('menu')}>
              Cancelar
            </Button>
            <Button onClick={confirm} loading={pending} disabled={!name.trim()}>
              Confirmar
            </Button>
          </div>
        </div>
      )}
      {selecting ? <ProductSelect items={stock} onSelect={setTarget} onClose={() => setSelecting(false)} /> : null}
    </Frame>
  );
}

/** Custo que faltou numa venda: "quanto você pagou nela?" → o lucro passa a contar. */
/** Fica montado mesmo sem pendência: assim a confirmação do lucro sobrevive à atualização da tela. */
export function CostPendingPanel({ itemId, name, needed }: { itemId: string; name: string; needed: boolean }) {
  const dialog = useDialog();
  const [cost, setCost] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const save = () =>
    startTransition(async () => {
      const value = parseMoneyInput(cost);
      if (value === null) return setError('Informe quanto você pagou.');
      setError(null);
      const res = await resolveItemCostAction(itemId, value);
      if (!res.ok) return setError(res.error);
      setDone(res.profit !== undefined ? `Custo salvo. Lucro da venda: ${formatBRL(res.profit)}.` : 'Custo salvo.');
      dialog.refresh();
    });

  if (done) return <Alert tone="success">{done}</Alert>;
  if (!needed) return null;
  return (
    <Frame title="Falta o custo" text={`Quanto você pagou nessa mercadoria (${name})? Sem isso o lucro da venda não entra no "Ganhei este mês".`}>
      <MoneyField label="Valor de compra" value={cost} onChange={setCost} />
      {error ? <Alert>{error}</Alert> : null}
      <Button className="w-full" onClick={save} loading={pending} disabled={!cost.trim()}>
        Salvar custo
      </Button>
    </Frame>
  );
}
