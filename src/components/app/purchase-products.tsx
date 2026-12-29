'use client';
// Diálogos que põem uma mercadoria no pedido de compra: cadastrar uma nova ou escolher uma do estoque.
import { useEffect, useState } from 'react';
import { Package } from 'lucide-react';
import { listPurchaseProductsAction } from '@/app/actions/purchases';
import type { PurchaseProduct } from '@/lib/domain/app-data';
import type { ItemType } from '@/lib/domain/item-types';
import { formatBRL, matchesSearch } from '@/lib/format';
import { ItemForm } from '@/components/app/item-form';
import { SearchBox } from '@/components/app/pickers';
import { Badge } from '@/components/ui/layout';
import { Button, Spinner } from '@/components/ui/button';
import { SheetModal } from '@/components/ui/responsive-dialog';

export type PickedProduct = Pick<PurchaseProduct, 'id' | 'name' | 'category' | 'targetSalePrice' | 'currentCost'>;

export function NewProductDialog({ types, onCreated, onClose }: { types: ItemType[]; onCreated: (product: PickedProduct) => void; onClose: () => void }) {
  return (
    <SheetModal title="Nova mercadoria" onClose={onClose}>
      <ItemForm types={types} forPurchase={onCreated} />
    </SheetModal>
  );
}

/** Um clique escolhe e fecha. `taken`: as que já estão no pedido. */
export function SelectProductDialog({ purchaseId, types, taken, onSelect, onClose }: { purchaseId?: string; types: ItemType[]; taken: string[]; onSelect: (product: PickedProduct) => void; onClose: () => void }) {
  const [products, setProducts] = useState<PurchaseProduct[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let live = true;
    listPurchaseProductsAction(purchaseId)
      .then((res) => {
        if (!live) return;
        if (res.ok) setProducts(res.products);
        else setError(res.error);
      })
      .catch(() => live && setError('Sem conexão. Tente de novo.'));
    return () => {
      live = false;
    };
  }, [purchaseId, attempt]);

  const typeName = (code: string | null) => types.find((t) => t.code === code)?.name;
  const free = products?.filter((p) => !taken.includes(p.id));
  const results = free?.filter((p) => matchesSearch(query, p.name, p.detail, typeName(p.category)));

  return (
    <SheetModal title="Selecionar mercadoria" onClose={onClose}>
      <div className="space-y-4">
        <SearchBox value={query} onChange={setQuery} label="Buscar mercadoria" placeholder="Buscar (título, marca, modelo…)" />
        {error ? (
          <div role="alert" className="space-y-3">
            <p>{error}</p>
            <Button variant="secondary" onClick={() => { setError(null); setAttempt(attempt + 1); }}>Tentar novamente</Button>
          </div>
        ) : !results ? (
          <p role="status" className="text-slate-400"><Spinner /> Carregando…</p>
        ) : results.length === 0 ? (
          <p className="text-slate-400">{query && free?.length ? `Nenhuma mercadoria com “${query}”.` : 'Nenhuma mercadoria livre no estoque. As vendidas e as que já estão em outro pedido não aparecem.'}</p>
        ) : (
          <ul aria-label="Mercadorias do estoque" className="space-y-2">
            {results.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => onSelect(p)} className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-white/10 bg-white/3 px-3 py-2 text-left hover:border-white/40 hover:bg-white/6">
                  {p.photoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- endereço assinado e temporário
                    <img src={p.photoUrl} alt="" className="size-11 shrink-0 rounded-lg object-cover" />
                  ) : (
                    <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-white/6 text-slate-400"><Package className="size-5" aria-hidden /></span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-base font-semibold text-white">{p.name}</span>
                    <span className="block truncate text-sm text-slate-400">{[typeName(p.category), p.detail].filter(Boolean).join(' · ')}</span>
                  </span>
                  {p.targetSalePrice !== null ? <span className="tabular hidden shrink-0 text-sm text-slate-300 sm:block">venda {formatBRL(p.targetSalePrice)}</span> : null}
                  <Badge>{p.statusLabel}</Badge>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SheetModal>
  );
}
