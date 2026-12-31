'use client';
// Diálogos que põem uma mercadoria no pedido de compra: cadastrar uma nova ou escolher uma do estoque.
import { useCallback } from 'react';
import { toast } from 'sonner';
import { listPurchaseProductsAction } from '@/app/actions/purchases';
import type { PurchaseProduct } from '@/lib/domain/app-data';
import type { ItemType } from '@/lib/domain/item-types';
import { formatBRL } from '@/lib/format';
import { ItemForm } from '@/components/app/item-form';
import { isAvailable, productView } from '@/components/app/selects/product-view';
import { RecordSelect, type Loader } from '@/components/app/selects/record-select';
import { SheetModal } from '@/components/ui/responsive-dialog';

export type PickedProduct = Pick<PurchaseProduct, 'id' | 'name' | 'category' | 'targetSalePrice' | 'currentCost'>;

export function NewProductDialog({ types, onCreated, onClose }: { types: ItemType[]; onCreated: (product: PickedProduct) => void; onClose: () => void }) {
  return (
    <SheetModal title="Nova mercadoria" onClose={onClose}>
      <ItemForm
        types={types}
        forPurchase={(product) => {
          onCreated(product);
          toast.success('Mercadoria cadastrada. Falta salvar o pedido.');
        }}
      />
    </SheetModal>
  );
}

const view = productView<PurchaseProduct>((p) => (p.currentCost ? `Custo: ${formatBRL(p.currentCost)}` : null));
const STATUSES = ['Disponível', 'Reservado', 'Em pedido'].map((value) => ({ value, label: value }));

/** `taken`: as que já estão no pedido. */
export function SelectProductDialog({ purchaseId, types, taken, onSelect, onClose }: { purchaseId?: string; types: ItemType[]; taken: string[]; onSelect: (product: PickedProduct) => void; onClose: () => void }) {
  const source: Loader<PurchaseProduct> = useCallback(async () => {
    const res = await listPurchaseProductsAction(purchaseId);
    return res.ok ? { ok: true, records: res.products } : res;
  }, [purchaseId]);

  return (
    <RecordSelect
      {...view}
      source={source}
      offered={(p) => !taken.includes(p.id)}
      filter={{ label: 'Situação', all: 'Todos os Itens', options: STATUSES, test: (p, value) => (value === 'Disponível' ? isAvailable(p) : p.statusLabel === value) }}
      empty={{ title: 'Nenhuma mercadoria encontrada', none: 'Nenhuma mercadoria livre no estoque. As vendidas e as que já estão em outro pedido não aparecem.', tryOther: 'Tente termos mais genéricos ou verifique a ortografia.' }}
      create={{
        label: 'Nova Mercadoria',
        form: ({ cancel }) => (
          <NewProductDialog
            types={types}
            onClose={cancel}
            onCreated={(product) => {
              onSelect(product);
              onClose();
            }}
          />
        ),
      }}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}
