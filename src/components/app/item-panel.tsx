'use client';
// Custos agregados da mercadoria. Custo total = compra + custos (motor de CMV).
import { useState, useTransition } from 'react';
import { useDialog } from '@/components/ui/responsive-dialog';
import { Plus, Trash2 } from 'lucide-react';
import { addItemCostFormAction, removeItemCostAction } from '@/app/actions/items';
import { saleMargin } from '@/lib/domain/items';
import { toCents } from '@/lib/finance/money';
import { formatBRL, parseMoneyInput } from '@/lib/format';
import { Alert, Card, Row } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { MoneyField, SelectField, TextField } from '@/components/ui/form';

export interface Cost {
  id: string;
  category: string;
  description: string;
  amount: number;
}
type NewCost = Omit<Cost, 'id'>;
/** Resposta de quem grava: o erro a mostrar, ou null quando deu certo. */
type Saved = Promise<string | null>;

function CostDialog({ costTypes, onAdd, onClose }: { costTypes: string[]; onAdd: (cost: NewCost) => Saved; onClose: () => void }) {
  const [category, setCategory] = useState(costTypes.length === 1 ? costTypes[0] : '');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <Modal title="Adicionar custo" busy={pending} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const value = parseMoneyInput(amount);
          if (!category) return setError('Escolha o tipo de custo.');
          if (value === null || value <= 0) return setError('Informe o valor do custo.');
          setError(null);
          startTransition(async () => {
            const failed = await onAdd({ category, description: description.trim(), amount: value }).catch(() => 'Sem conexão. Confira se o custo foi salvo antes de tentar de novo.');
            if (failed) setError(failed);
            else onClose();
          });
        }}
      >
        <SelectField label="Tipo de custo" required value={category} onChange={setCategory} options={costTypes.map((name) => ({ value: name, label: name }))} />
        <TextField label="Descrição" value={description} onChange={(e) => setDescription(e.target.value)} hint="Opcional (ex.: troca de vidro)" autoComplete="off" maxLength={200} />
        <MoneyField label="Valor" required value={amount} onChange={setAmount} />
        {error ? <Alert>{error}</Alert> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={pending} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={pending}>
            Adicionar
          </Button>
        </div>
      </form>
    </Modal>
  );
}

const costLabel = (c: Cost) => (c.description && c.description !== c.category ? `${c.category} · ${c.description}` : c.category);

/** Compra + custos = total. Quem usa decide onde gravar. */
export function CostsCard({ acquisitionCost, salePrice, costs, costTypes, editable, noMargin, onAdd, onRemove }: { acquisitionCost: number; salePrice: number | null; costs: Cost[]; costTypes: string[]; editable: boolean; noMargin: string; onAdd: (cost: NewCost) => Saved; onRemove: (id: string) => Saved }) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Sem preço ou sem custo não há margem: `noMargin` diz o que falta
  const totalCents = toCents(acquisitionCost) + costs.reduce((acc, c) => acc + toCents(c.amount), 0);
  const margin = salePrice === null ? null : saleMargin(salePrice, totalCents / 100);
  const remove = (id: string) =>
    startTransition(async () => setError(await onRemove(id).catch(() => 'Sem conexão. Tente de novo.')));

  return (
    <Card>
      <Row label="Compra" value={formatBRL(acquisitionCost)} tone="buy" />
      {costs.map((c) => (
        <div key={c.id} className="flex items-center gap-2">
          <div className="flex-1">
            <Row label={costLabel(c)} value={formatBRL(c.amount)} tone="extra" />
          </div>
          {editable ? (
            <button
              type="button"
              onClick={() => remove(c.id)}
              disabled={pending}
              aria-label={`Remover custo ${c.category} de ${formatBRL(c.amount)}`}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full text-slate-400 hover:bg-white/5 hover:text-rose-300"
            >
              <Trash2 className="h-5 w-5" aria-hidden />
            </button>
          ) : null}
        </div>
      ))}
      <div className="mt-1 border-t border-white/10 pt-1">
        <Row label="Custo total" value={formatBRL(totalCents / 100)} strong tone="total" />
      </div>
      <div className="mt-1 border-t border-white/10 pt-1">
        {margin ? (
          <>
            <Row label="Preço de venda" value={formatBRL(salePrice)} tone="sale" />
            <Row
              label="Margem prevista"
              value={`${formatBRL(margin.value)}${margin.percent === null ? '' : ` (${margin.percent.toLocaleString('pt-BR')}%)`}`}
              strong
              tone={margin.value < 0 ? 'rose' : 'profit'}
            />
          </>
        ) : (
          <p className="py-1.5 text-base text-slate-400">{noMargin}</p>
        )}
      </div>
      {error ? <div className="mt-3"><Alert>{error}</Alert></div> : null}
      {editable && costTypes.length === 0 ? (
        <p className="mt-3 text-sm text-slate-400">Este tipo de mercadoria não tem tipos de custo. Cadastre em Configurações → Tipos de mercadoria.</p>
      ) : editable ? (
        <Button variant="secondary" className="mt-3 w-full" onClick={() => setAdding(true)}>
          <Plus className="h-5 w-5" aria-hidden /> Adicionar custo
        </Button>
      ) : null}
      {adding ? <CostDialog costTypes={costTypes} onAdd={onAdd} onClose={() => setAdding(false)} /> : null}
    </Card>
  );
}

/** Mercadoria já cadastrada: cada custo é gravado na hora. */
export function ItemCostsPanel({ itemId, acquisitionCost, salePrice, costPending, costs, costTypes, editable }: { itemId: string; acquisitionCost: number; salePrice: number | null; costPending: boolean; costs: Cost[]; costTypes: string[]; editable: boolean }) {
  const dialog = useDialog();
  const done = (res: { ok: true } | { ok: false; error: string }) => {
    if (!res.ok) return res.error;
    dialog.refresh();
    return null;
  };
  return (
    <CostsCard
      acquisitionCost={acquisitionCost}
      salePrice={costPending ? null : salePrice}
      noMargin={costPending ? 'Informe quanto você pagou para ver a margem.' : editable ? 'Salve o preço de venda na aba Dados para ver a margem.' : 'Sem preço de venda registrado.'}
      costs={costs}
      costTypes={costTypes}
      editable={editable}
      onAdd={async (cost) => done(await addItemCostFormAction(itemId, cost))}
      onRemove={async (id) => done(await removeItemCostAction(id))}
    />
  );
}
