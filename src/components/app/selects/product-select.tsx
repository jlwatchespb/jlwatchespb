'use client';
// Mercadoria do estoque para vender, trocar ou vincular. A do pedido de compra tem outra lista: purchase-products.tsx.
import { useState } from 'react';
import type { ItemOption } from '@/lib/domain/app-data';
import { formatBRL, parseMoneyInput } from '@/lib/format';
import { Alert } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { MoneyField, TextField } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { distinct, productView } from './product-view';
import { RecordSelect } from './record-select';

const view = productView<ItemOption>((i) => (i.isNew && i.knownCost === undefined ? 'Custo depois' : `Custo: ${formatBRL(i.totalCost)}`));

export function ProductSelect({
  items,
  selected,
  allowUnstocked = false,
  onSelect,
  onClose,
}: {
  items: ItemOption[];
  selected?: ItemOption | null;
  /** Venda/troca: permite descrever uma mercadoria que não está no estoque (nasce junto com o negócio). */
  allowUnstocked?: boolean;
  onSelect: (item: ItemOption) => void;
  onClose: () => void;
}) {
  return (
    <RecordSelect
      {...view}
      source={items}
      selected={selected}
      filter={{ label: 'Tipo de mercadoria', all: 'Todos os Tipos', options: distinct(items.map((i) => i.typeName)), test: (i, value) => i.typeName === value }}
      empty={{ title: 'Nenhuma mercadoria encontrada', none: 'Nenhuma mercadoria disponível no estoque.', tryOther: 'Tente termos mais genéricos ou verifique a ortografia.' }}
      create={
        allowUnstocked
          ? { label: 'Fora do Estoque', form: ({ query, cancel, choose }) => <UnstockedForm initialName={query} onCancel={cancel} onCreated={choose} /> }
          : undefined
      }
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}

/** Nada é gravado agora: a mercadoria nasce com o negócio, e o custo pode ser informado depois. */
function UnstockedForm({ initialName, onCreated, onCancel }: { initialName: string; onCreated: (i: ItemOption) => void; onCancel: () => void }) {
  const [name, setName] = useState(initialName);
  const [cost, setCost] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    const known = cost.trim() ? parseMoneyInput(cost) : undefined;
    if (known === null) return setError('Valor inválido.');
    onCreated({ id: `novo-${Date.now()}`, name: name.trim(), detail: 'Fora do estoque', totalCost: known ?? 0, targetSalePrice: null, isNew: true, knownCost: known });
  };

  return (
    <Modal title="Mercadoria fora do estoque" onClose={onCancel}>
      <div className="space-y-3">
        <TextField label="Título" required value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" placeholder="iPhone 13 128GB Preto" />
        <MoneyField label="Quanto você pagou nela" value={cost} onChange={setCost} hint="Se não souber agora, deixe vazio: o lucro entra quando você informar" />
        {error ? <Alert>{error}</Alert> : null}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="ghost" onClick={onCancel}>
            Cancelar
          </Button>
          <Button onClick={save} disabled={!name.trim()}>
            Salvar
          </Button>
        </div>
      </div>
    </Modal>
  );
}
