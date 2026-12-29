'use client';
// Cadastro/edição de mercadoria. Serve para vários mercados: os campos de identificação mudam
// conforme o tipo cadastrado em Configurações (IMEI, placa/ano, número de série).
import { useEffect, useState } from 'react';
import { useRecordSection } from '@/components/ui/record-tabs';
import { DialogFooter, useDialog } from '@/components/ui/responsive-dialog';
import { Camera, Plus, Trash2 } from 'lucide-react';
import { createItemFormAction, updateItemFormAction } from '@/app/actions/items';
import { createClient } from '@/lib/supabase/client';
import { itemTypeOptions, type ItemType, type ItemTypeField } from '@/lib/domain/item-types';
import { COST_CATEGORIES, costCategoryLabel } from '@/lib/domain/views';
import { formatBRL, moneyInputValue, parseMoneyInput } from '@/lib/format';
import { toCents } from '@/lib/finance/money';
import { Alert, Row } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { MoneyField, SelectField, TextAreaField, TextField } from '@/components/ui/form';

export interface ItemFormInitial {
  id?: string;
  name?: string;
  category?: string | null;
  brand?: string | null;
  model?: string | null;
  identifier?: string | null;
  imei?: string | null;
  serialNumber?: string | null;
  plate?: string | null;
  modelYear?: number | null;
  acquisitionCost?: number;
  targetSalePrice?: number | null;
  description?: string | null;
  photoPath?: string | null;
  photoUrl?: string | null;
  status?: string;
  extraCosts?: number;
  costPending?: boolean;
}

async function shrinkImage(file: File): Promise<Blob> {
  // Foto de celular chega com vários MB: reduz para até 1280px em JPEG antes de enviar
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    return blob ?? file;
  } catch {
    return file;
  }
}

export function ItemForm({ types, initial = {}, returnTo }: { types: ItemType[]; initial?: ItemFormInitial; returnTo?: string }) {
  const dialog = useDialog();
  const editing = !!initial.id;
  const [form, setForm] = useState({
    name: initial.name ?? '',
    category: initial.category ?? '',
    brand: initial.brand ?? '',
    model: initial.model ?? '',
    identifier: initial.identifier ?? '',
    imei: initial.imei ?? '',
    serialNumber: initial.serialNumber ?? '',
    plate: initial.plate ?? '',
    modelYear: initial.modelYear ? String(initial.modelYear) : '',
    description: initial.description ?? '',
  });
  const [cost, setCost] = useState(moneyInputValue(initial.acquisitionCost));
  const [price, setPrice] = useState(moneyInputValue(initial.targetSalePrice ?? undefined));
  const [extraCosts, setExtraCosts] = useState<Array<{ key: number; category: string; amount: string }>>([]);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(initial.photoUrl ?? null);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedId, setSavedId] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  // Sem tipo escolhido, mostra todos os campos de identificação
  const fields = types.find((t) => t.code === form.category)?.fields;
  const shows = (field: ItemTypeField) => !fields || fields.includes(field);
  const vehicle = !!fields?.includes('placa') && !fields.includes('serie');

  const acquisition = parseMoneyInput(cost);
  const parsedCosts = extraCosts.map((c) => ({ ...c, value: parseMoneyInput(c.amount) }));
  const totalCents = toCents(acquisition ?? 0) + toCents(initial.extraCosts ?? 0) + parsedCosts.reduce((acc, c) => acc + toCents(c.value ?? 0), 0);

  /** Caminho da foto enviada; undefined = sem foto nova; null = envio falhou (item salva sem ela). */
  const uploadPhoto = async (): Promise<string | null | undefined> => {
    if (!photo) return undefined;
    try {
      const blob = await shrinkImage(photo);
      const path = `loja/${crypto.randomUUID()}.jpg`;
      const { error: uploadError } = await createClient()
        .storage.from('item-photos')
        .upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      return uploadError ? null : path;
    } catch {
      return null;
    }
  };

  const section = useRecordSection();

  useEffect(
    () => () => {
      if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview);
    },
    [preview]
  );

  const destination = (id: string) => {
    if (!returnTo) return;
    const url = new URL(returnTo, location.origin);
    url.searchParams.set('item', id);
    return url.pathname + url.search + url.hash;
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
    const badCost = parsedCosts.find((c) => c.value === null || c.value <= 0);
    if (badCost) {
      setError('Preencha o valor de cada custo adicional (ou remova a linha).');
      return;
    }
    const year = form.modelYear.trim() ? Number(form.modelYear) : null;

    setSaving(true);
    try {
      const uploaded = await uploadPhoto();
      const input = {
        ...form,
        modelYear: year,
        acquisitionCost: acquisition,
        targetSalePrice: salePrice,
        photoPath: uploaded === undefined ? (initial.photoPath ?? null) : (uploaded ?? initial.photoPath ?? null),
      };

      let itemId: string;
      let costsSaved = true;
      if (editing) {
        const res = await updateItemFormAction(initial.id!, input);
        if (!res.ok) return setError(res.error);
        itemId = initial.id!;
      } else {
        const res = await createItemFormAction(
          input,
          parsedCosts.map((c) => ({ category: c.category, amount: c.value! }))
        );
        if (!res.ok) return setError(res.error);
        itemId = res.itemId;
        costsSaved = res.costsSaved;
      }
      const warnings: string[] = [];
      if (photo && uploaded === null) warnings.push('Não consegui enviar a foto; a mercadoria foi salva sem ela.');
      if (!costsSaved) warnings.push('Os custos adicionais não foram gravados; adicione de novo na tela da mercadoria.');
      if (warnings.length > 0) {
        dialog.clean();
        dialog.refresh();
        setWarning(warnings.join(' '));
        setSavedId(itemId);
        return;
      }
      dialog.onSaved('Mercadoria salva.', destination(itemId));
    } catch {
      setError('Não foi possível salvar. Confira a conexão e tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      id="item-form"
      className="grid items-start gap-5 md:grid-cols-[220px_1fr]"
      onSubmit={(e) => {
        e.preventDefault();
        section.reveal();
        void submit().then(() =>
          requestAnimationFrame(() => {
            const form = document.getElementById('item-form');
            const alert = form?.querySelector<HTMLElement>('[role=alert], [role=status]');
            if (!alert) return;
            const field = alert.textContent?.includes('IMEI') ? form?.querySelector<HTMLInputElement>('[name=imei]') : null;
            alert.tabIndex = -1;
            (field ?? alert).focus();
          })
        );
      }}
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <span className="block text-sm font-medium text-slate-300">Foto</span>
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element -- foto local/assinada, sem otimização de imagem
            <img src={preview} alt="Foto da mercadoria" className="aspect-square w-full max-w-52 rounded-2xl border border-white/10 object-cover" />
          ) : (
            <div className="hidden aspect-square place-items-center rounded-2xl border border-dashed border-white/15 bg-white/3 text-slate-500 md:grid">
              <Camera size={36} />
            </div>
          )}
          <label className="inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-2xl border border-white/10 bg-white/6 px-5 text-base font-semibold text-slate-100 hover:bg-white/10 focus-within:outline-2 focus-within:outline-emerald-400">
            <Camera className="h-5 w-5" aria-hidden />
            {preview ? 'Trocar foto' : 'Adicionar foto'}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                setPhoto(file);
                setPreview(file ? URL.createObjectURL(file) : (initial.photoUrl ?? null));
              }}
            />
          </label>
        </div>

        <div className="rounded-xl bg-white/5 p-3 text-sm">
          <p className="text-slate-400">Custo total</p>
          <p className="tabular text-xl font-semibold">{initial.costPending ? '—' : formatBRL(totalCents / 100)}</p>
          {!initial.costPending && parseMoneyInput(price) !== null && (
            <>
              <p className="mt-3 text-slate-400">Margem prevista</p>
              <p className="tabular font-semibold">{formatBRL((toCents(parseMoneyInput(price)!) - totalCents) / 100)}</p>
            </>
          )}
        </div>
      </div>
      <div className="min-w-0 space-y-4">
        <TextField
          label="Nome / descrição"
          required
          value={form.name}
          onChange={set('name')}
          placeholder="Seiko SBTR021 Crono"
          autoComplete="off"
          autoFocus={!editing}
        />
        <SelectField
          label="Tipo"
          value={form.category}
          onChange={set('category')}
          options={[{ value: '', label: 'Escolha (opcional)' }, ...itemTypeOptions(types, initial.category)]}
          hint="Cadastre outros tipos em Configurações"
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Marca" value={form.brand} onChange={set('brand')} autoComplete="off" placeholder={vehicle ? 'Honda' : 'Seiko'} />
          <TextField
            label="Modelo"
            value={form.model}
            onChange={set('model')}
            autoComplete="off"
            placeholder={vehicle ? 'XRE 300' : 'SBTR021 Crono'}
          />
          {shows('imei') ? (
            <TextField
              label="IMEI"
              name="imei"
              inputMode="numeric"
              value={form.imei}
              onChange={set('imei')}
              autoComplete="off"
              hint="15 dígitos (*#06#)"
            />
          ) : null}
          {shows('serie') ? <TextField label="Número de série" value={form.serialNumber} onChange={set('serialNumber')} autoComplete="off" /> : null}
          {shows('placa') ? <TextField label="Placa" value={form.plate} onChange={set('plate')} autoComplete="off" placeholder="ABC1D23" /> : null}
          {shows('placa') ? (
            <TextField label="Ano" inputMode="numeric" value={form.modelYear} onChange={set('modelYear')} autoComplete="off" placeholder="2022" />
          ) : null}
          <TextField
            label="Identificação"
            value={form.identifier}
            onChange={set('identifier')}
            autoComplete="off"
            hint="Chassi, cor, código… o que ajudar a achar"
          />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <MoneyField label="Valor de compra" required value={cost} onChange={setCost} />
          <MoneyField label="Preço de venda sugerido" value={price} onChange={setPrice} hint="Opcional" />
        </div>

        {!editing ? (
          <div className="space-y-3 rounded-2xl border border-white/10 bg-white/3 p-4">
            <p className="text-base font-semibold text-white">Custos adicionais</p>
            {extraCosts.map((c, idx) => (
              <div key={c.key} className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                <SelectField
                  label={`Tipo ${idx + 1}`}
                  value={c.category}
                  onChange={(e) => setExtraCosts((list) => list.map((x) => (x.key === c.key ? { ...x, category: e.target.value } : x)))}
                  options={COST_CATEGORIES}
                />
                <MoneyField
                  label="Valor"
                  value={c.amount}
                  onChange={(v) => setExtraCosts((list) => list.map((x) => (x.key === c.key ? { ...x, amount: v } : x)))}
                />
                <Button
                  variant="ghost"
                  aria-label={`Remover custo ${idx + 1}`}
                  onClick={() => setExtraCosts((list) => list.filter((x) => x.key !== c.key))}
                >
                  <Trash2 className="h-5 w-5" aria-hidden />
                </Button>
              </div>
            ))}
            <Button
              variant="secondary"
              className="w-full"
              onClick={() => setExtraCosts((list) => [...list, { key: Date.now(), category: 'reparo', amount: '' }])}
            >
              <Plus className="h-5 w-5" aria-hidden /> Adicionar custo
            </Button>
            <div className="border-t border-white/10 pt-2">
              <Row label="Compra" value={formatBRL(acquisition ?? 0)} />
              {parsedCosts.map((c) => (
                <Row key={c.key} label={costCategoryLabel(c.category)} value={formatBRL(c.value ?? 0)} />
              ))}
              <Row label="Custo total" value={formatBRL(totalCents / 100)} strong tone="sky" />
            </div>
          </div>
        ) : null}

        <TextAreaField label="Observações" value={form.description} onChange={set('description')} hint="Estado, acessórios, defeitos…" />

        {error ? <Alert>{error}</Alert> : null}
        {warning ? (
          <Alert tone="warning">
            {warning}
            {savedId ? (
              <Button variant="secondary" onClick={() => dialog.onSaved('Mercadoria salva.', destination(savedId) ?? `/app/estoque/${savedId}`)}>
                Continuar
              </Button>
            ) : null}
          </Alert>
        ) : null}
      </div>
      <DialogFooter>
        <Button form="item-form" type="submit" loading={saving} disabled={!form.name.trim() || !!savedId}>
          {saving ? 'Salvando…' : editing ? 'Salvar alterações' : 'Salvar mercadoria'}
        </Button>
      </DialogFooter>
    </form>
  );
}
