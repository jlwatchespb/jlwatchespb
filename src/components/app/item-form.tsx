'use client';
// Cadastro/edição de mercadoria. Os campos do meio são os do tipo escolhido, montados em Configurações.
// Na mercadoria nova as abas Imagens e Custos ficam aqui e tudo é gravado junto; depois cada aba grava a sua parte.
import { useEffect, useRef, useState } from 'react';
import { RecordTabs, useRecordSection } from '@/components/ui/record-tabs';
import { DialogFooter, useDialog } from '@/components/ui/responsive-dialog';
import { createItemFormAction, updateItemFormAction } from '@/app/actions/items';
import { fieldText, type FieldValues, type ItemField } from '@/lib/domain/item-fields';
import { costTypesOf, fieldsOfType, itemTypeOptions, onlyItemType, type ItemType } from '@/lib/domain/item-types';
import { EDITABLE_ITEM_STATUSES } from '@/lib/domain/items';
import { ItemFieldInput } from '@/components/app/item-field-input';
import { ImagesField, photosNotSent, uploadItemPhoto, type ItemImage } from '@/components/app/item-images';
import { CostsCard, type Cost } from '@/components/app/item-panel';
import { moneyInputValue, parseMoneyInput } from '@/lib/format';
import { Alert } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { MoneyField, SelectField, TextAreaField, TextField } from '@/components/ui/form';

export interface ItemFormInitial {
  id?: string;
  name?: string;
  category?: string | null;
  identifier?: string | null;
  values?: FieldValues;
  acquisitionCost?: number;
  targetSalePrice?: number | null;
  description?: string | null;
  status?: string;
  statusLabel?: string;
}

/** Imagem escolhida antes de a mercadoria existir; `path` aparece quando o envio termina. */
type NewImage = ItemImage & { file: File; path?: string };

/** `forPurchase`: cadastro feito dentro de um pedido de compra. Custos e status vêm do pedido, então não são pedidos aqui. */
export function ItemForm({ types, initial = {}, returnTo, forPurchase, releaseReservation }: {
  releaseReservation?: boolean;
  types: ItemType[];
  initial?: ItemFormInitial;
  returnTo?: string;
  forPurchase?: (product: { id: string; name: string; category: string | null; targetSalePrice: number | null; currentCost: null }) => void;
}) {
  const dialog = useDialog();
  const editing = !!initial.id;
  const [form, setForm] = useState({
    name: initial.name ?? '',
    category: initial.category ?? (editing ? '' : onlyItemType(types)),
    identifier: initial.identifier ?? '',
    description: initial.description ?? '',
    status: releaseReservation ? 'disponivel' : initial.status ?? 'disponivel',
  });
  const [cost, setCost] = useState(moneyInputValue(initial.acquisitionCost));
  const [price, setPrice] = useState(moneyInputValue(initial.targetSalePrice ?? undefined));
  const [costs, setCosts] = useState<Cost[]>([]);
  const [images, setImages] = useState<NewImage[]>([]);
  const previews = useRef<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // Ao trocar de tipo, o que já foi digitado continua nos campos que os dois tipos têm em comum
  const [typed, setTyped] = useState<Record<string, string>>({});
  const fields = fieldsOfType(types, form.category);
  const typedKey = (f: ItemField) => `${f.kind}:${f.key}`;
  const valueOf = (f: ItemField) => typed[typedKey(f)] ?? fieldText(f, initial.values?.[f.key]);

  // Um status que não se escolhe na mão (em preparação) continua na lista enquanto for o atual
  const editable = EDITABLE_ITEM_STATUSES.find((s) => s.value === form.status)?.value;
  const statuses = [...EDITABLE_ITEM_STATUSES, ...(initial.status && !EDITABLE_ITEM_STATUSES.some((s) => s.value === initial.status) ? [{ value: initial.status, label: initial.statusLabel ?? initial.status }] : [])];

  const acquisition = forPurchase ? 0 : parseMoneyInput(cost);
  const section = useRecordSection();

  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  const addImages = (files: File[]) =>
    setImages([
      ...images,
      ...files.map((file) => {
        const url = URL.createObjectURL(file);
        previews.current.push(url);
        return { key: url, url, file };
      }),
    ]);

  const destination = (id: string) => {
    if (!returnTo) return `/app/estoque/${id}`;
    const url = new URL(returnTo, location.origin);
    url.searchParams.set('item', id);
    return url.pathname + url.search + url.hash;
  };

  const finish = (id: string) => {
    if (forPurchase) forPurchase({ id, name: form.name.trim(), category: form.category || null, targetSalePrice: price.trim() ? parseMoneyInput(price) : null, currentCost: null });
    else dialog.onSaved('Mercadoria salva.', destination(id));
  };

  const submit = async () => {
    if (saving || savedId) return;
    setError(null);
    setWarning(null);
    if (acquisition === null) {
      setError('Informe o valor de compra.');
      return;
    }
    const salePrice = price.trim() ? parseMoneyInput(price) : null;
    if (price.trim() && salePrice === null) {
      setError('Preço de venda inválido.');
      return;
    }

    setSaving(true);
    let done = false;
    try {
      const input = {
        ...form,
        // Só vai quando mudou: outra pessoa pode ter reservado enquanto a ficha estava aberta
        status: form.status === initial.status ? undefined : editable,
        values: Object.fromEntries(fields.map((f) => [f.key, valueOf(f)])),
        acquisitionCost: acquisition,
        targetSalePrice: salePrice,
      };

      let itemId: string;
      let costsSaved = true;
      let notSent = 0;
      if (editing) {
        const res = await updateItemFormAction(initial.id!, input);
        if (!res.ok) return setError(res.error);
        itemId = initial.id!;
      } else {
        // Se salvar falhar, o que já foi enviado não é enviado de novo
        const sent: NewImage[] = [];
        for (const image of images) sent.push(image.path ? image : { ...image, path: (await uploadItemPhoto(image.file)) ?? undefined });
        setImages(sent);
        const photos = sent.flatMap((i) => i.path ?? []);
        notSent = sent.length - photos.length;
        const res = await createItemFormAction({ ...input, photos, forPurchase: !!forPurchase }, costs);
        if (!res.ok) return setError(res.error);
        itemId = res.itemId;
        costsSaved = res.costsSaved;
      }
      const warnings: string[] = [];
      if (notSent) warnings.push(`A mercadoria foi salva. ${photosNotSent(notSent)}`);
      if (!costsSaved) warnings.push('Os custos adicionais não foram gravados; adicione de novo na tela da mercadoria.');
      if (warnings.length > 0) {
        dialog.refresh();
        setWarning(warnings.join(' '));
        setSavedId(itemId);
        return;
      }
      done = true; // o botão continua ocupado até a ficha recarregar
      finish(itemId);
    } catch {
      setError('Não foi possível salvar. Confira a conexão e tente novamente.');
    } finally {
      if (!done) setSaving(false);
    }
  };

  const data = (
    <div className="min-w-0 space-y-4">
      <div className={forPurchase ? '' : 'grid grid-cols-2 items-start gap-4'}>
        <SelectField
          label="Tipo"
          value={form.category}
          onChange={(category) => setForm((f) => ({ ...f, category }))}
          options={[{ value: '', label: 'Escolha (opcional)' }, ...itemTypeOptions(types, initial.category)]}
        />
        {forPurchase ? null : <SelectField label="Status" value={form.status} onChange={(status) => setForm((f) => ({ ...f, status }))} options={statuses} />}
      </div>
      <TextField
        label="Título"
        required
        value={form.name}
        onChange={set('name')}
        placeholder="Seiko SBTR021 Crono"
        autoComplete="off"
        maxLength={160}
        autoFocus={!editing}
      />
      <TextAreaField label="Descrição" value={form.description} onChange={set('description')} maxLength={1000} hint="Estado, acessórios, defeitos…" />

      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((f) => (
          <ItemFieldInput key={typedKey(f)} field={f} value={valueOf(f)} onChange={(value) => setTyped((t) => ({ ...t, [typedKey(f)]: value }))} />
        ))}
        <TextField
          label="Identificação"
          value={form.identifier}
          onChange={set('identifier')}
          autoComplete="off"
          maxLength={160}
          hint="Número de série, código…"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {forPurchase ? null : <MoneyField label="Valor de compra" required value={cost} onChange={setCost} />}
        <MoneyField label="Preço de venda sugerido" value={price} onChange={setPrice} hint="Opcional" />
      </div>
    </div>
  );

  return (
    <form
      id="item-form"
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        section.reveal();
        void submit().then(() =>
          requestAnimationFrame(() => {
            const form = document.getElementById('item-form');
            const alert = form?.querySelector<HTMLElement>('[role=alert], [role=status]');
            if (!alert) return;
            alert.tabIndex = -1;
            alert.focus();
          })
        );
      }}
    >
      {editing ? (
        data
      ) : (
        <RecordTabs
          sections={[
            { label: 'Dados', content: data },
            {
              label: 'Imagens',
              content: (
                <ImagesField
                  images={images}
                  progress={saving ? 'Salvando…' : null}
                  onAdd={addImages}
                  onRemove={(key) => setImages(images.filter((i) => i.key !== key))}
                  onCover={(key) => setImages([...images.filter((i) => i.key === key), ...images.filter((i) => i.key !== key)])}
                />
              ),
            },
            ...(forPurchase ? [] : [{
              label: 'Custos',
              content: (
                <CostsCard
                  acquisitionCost={acquisition ?? 0}
                  salePrice={acquisition === null ? null : parseMoneyInput(price)}
                  noMargin="Preencha a compra e o preço de venda na aba Dados para ver a margem."
                  costs={costs}
                  costTypes={costTypesOf(types, form.category)}
                  editable={!saving}
                  onAdd={async (cost) => {
                    setCosts([...costs, { ...cost, id: crypto.randomUUID() }]);
                    return null;
                  }}
                  onRemove={async (id) => {
                    setCosts(costs.filter((c) => c.id !== id));
                    return null;
                  }}
                />
              ),
            }]),
          ]}
        />
      )}
      {error ? <Alert>{error}</Alert> : null}
      {warning ? (
        <Alert tone="warning">
          {warning}
          {savedId ? (
            <Button variant="secondary" onClick={() => finish(savedId)}>
              Continuar
            </Button>
          ) : null}
        </Alert>
      ) : null}
      <DialogFooter>
        <Button form="item-form" type="submit" loading={saving} disabled={!form.name.trim() || !!savedId}>
          {saving ? 'Salvando…' : editing ? 'Salvar alterações' : forPurchase ? 'Salvar e pôr no pedido' : 'Salvar mercadoria'}
        </Button>
      </DialogFooter>
    </form>
  );
}
