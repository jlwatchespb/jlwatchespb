'use client';
// Compra de qualquer país: dados do pedido + várias mercadorias. O custo em reais aparece enquanto digita,
// com a mesma conta que a entrada no estoque usa.
import { useRef, useState, type FormEvent } from 'react';
import { PurchaseTabs } from './finance/purchase-tabs';
import { useDialog, DialogFooter } from '@/components/ui/responsive-dialog';
import { ChevronDown, PackageSearch, Plus, Trash2 } from 'lucide-react';
import { savePurchaseAction } from '@/app/actions/purchases';
import { COUNTRIES, CURRENCIES, currencyOfCountry, findCurrency, formatCurrency } from '@/lib/currencies';
import type { SupplierOption } from '@/lib/domain/suppliers';
import { itemTypeOptions, type ItemType } from '@/lib/domain/item-types';
import { lineCost, purchaseError, purchaseItemName, purchaseTotals, serviceFromPercent, type PurchaseInput, type PurchaseLine } from '@/lib/domain/purchases';
import { NewProductDialog, SelectProductDialog, type PickedProduct } from '@/components/app/purchase-products';
import { PurchasePanel, type PurchasePanelProps } from '@/components/app/purchase-panel';
import { SelectorField } from '@/components/app/selects/record-select';
import { SupplierSelect } from '@/components/app/selects/supplier-select';
import { formatBRL, moneyInputValue, parseMoneyInput, parsePercentInput, parseRateInput } from '@/lib/format';
import { Alert, Card, Row } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { MoneyField, SelectField, SuggestField, TextAreaField, TextField } from '@/components/ui/form';

/** Nomes usados nos pedidos anteriores. */
export interface PurchaseSuggestions {
  methods: string[];
}

interface LineDraft {
  key: number;
  /** Mercadoria cadastrada; vazia só nos pedidos antigos, em que tipo, marca e modelo são da própria linha. */
  itemId: string | null;
  itemName: string | null;
  /** Valor de compra que ela já tem no estoque e que o pedido vai substituir. */
  currentCost: number | null;
  itemType: string;
  brand: string;
  model: string;
  color: string;
  quantity: string;
  declared: string;
  unit: string;
  serviceMode: 'percent' | 'fixed';
  service: string;
  freight: string;
  tax: string;
  price: string;
}

const percentText = (v: number) => String(v).replace('.', ',');

function toDraft(key: number, line?: PurchaseLine): LineDraft {
  const percent = line?.servicePercent ?? null;
  return {
    key, itemId: line?.itemId ?? null, itemName: line?.itemName ?? null, currentCost: null, itemType: line?.itemType ?? '', brand: line?.brand ?? '', model: line?.model ?? '', color: line?.color ?? '', quantity: String(line?.quantity ?? 1),
    declared: moneyInputValue(line?.declaredValue), unit: moneyInputValue(line?.unitValue),
    serviceMode: percent === null && line?.serviceValue ? 'fixed' : 'percent',
    service: percent !== null ? percentText(percent) : moneyInputValue(line?.serviceValue || null),
    freight: moneyInputValue(line?.freightValue || null), tax: moneyInputValue(line?.importTax || null), price: moneyInputValue(line?.targetSalePrice),
  };
}

/** Campo vazio vira `empty`; texto que não dá para ler vira NaN e é barrado na validação. */
const amount = <T,>(raw: string, empty: T): number | T => (raw.trim() ? parseMoneyInput(raw) ?? NaN : empty);

function toLine(d: LineDraft, currency: string): PurchaseLine {
  const unitValue = amount(d.unit, 0);
  const servicePercent = d.serviceMode === 'percent' && d.service.trim() ? parsePercentInput(d.service) ?? NaN : null;
  return {
    itemId: d.itemId, itemName: d.itemName, itemType: d.itemType, brand: d.brand.trim() || null, model: d.model.trim(), color: d.color.trim() || null, quantity: Number(d.quantity),
    declaredValue: amount(d.declared, null), unitValue, servicePercent,
    serviceValue: servicePercent !== null ? serviceFromPercent(unitValue, servicePercent, currency) : d.serviceMode === 'fixed' ? amount(d.service, 0) : 0,
    freightValue: amount(d.freight, 0), importTax: amount(d.tax, 0), targetSalePrice: amount(d.price, null),
  };
}

/** Só calcula quando todos os números da linha são legíveis. */
const calculable = (l: PurchaseLine, rate: number | null): rate is number =>
  !!rate && l.unitValue > 0 && [l.unitValue, l.serviceValue, l.freightValue, l.importTax, l.targetSalePrice ?? 0, l.quantity].every(Number.isFinite);

const GENERAL = 0;
const GOODS = 1;

/** `panel`: status do pedido que já existe, mostrado acima dos dados. */
export function PurchaseForm({ panel, number, initial, types, suggestions, today }: { panel?: PurchasePanelProps; number?: number; initial?: PurchaseInput; types: ItemType[]; suggestions: PurchaseSuggestions; today: string }) {
  const dialog = useDialog();
  const id = panel?.id;
  const [orderedOn, setOrderedOn] = useState(initial?.orderedOn ?? today);
  const [expectedOn, setExpectedOn] = useState(initial?.expectedOn ?? '');
  const [rateText, setRateText] = useState(initial ? percentText(initial.exchangeRate) : '');
  const [country, setCountry] = useState(initial?.originCountry ?? '');
  const [currencyCode, setCurrencyCode] = useState(initial?.currency ?? '');
  const [supplier, setSupplier] = useState<SupplierOption | null>(() => (initial?.supplierId ? { id: initial.supplierId, name: initial.origin ?? 'Fornecedor', document: null } : null));
  // Pedido antigo com o nome digitado: fica como está até escolherem um cadastrado
  const typedSupplier = initial && !initial.supplierId ? initial.origin : null;
  const [method, setMethod] = useState(initial?.shippingMethod ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() => initial?.items.map((l, i) => toDraft(i, l)) ?? []);
  const [open, setOpen] = useState<number | null>(initial?.items.length === 1 ? 0 : null);
  const [dialogOpen, setDialogOpen] = useState<'new' | 'select' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const draft = JSON.stringify([orderedOn, expectedOn, rateText, country, currencyCode, supplier?.id, method, notes, lines]);
  const [saved] = useState(draft);
  const [tab, setTab] = useState(GENERAL);
  const generalForm = useRef<HTMLFormElement>(null);

  const currency = findCurrency(currencyCode);
  const symbol = currency?.symbol ?? '';
  const national = currencyCode === 'BRL';
  const rate = national ? 1 : parseRateInput(rateText);
  const parsed = lines.map((l) => toLine(l, currencyCode));
  const ready = parsed.filter((l) => calculable(l, rate));
  const totals = rate ? purchaseTotals(ready, rate) : null;

  const changeCurrency = (code: string) => {
    if (code === currencyCode) return;
    setCurrencyCode(code);
    setRateText('');
  };
  const changeCountry = (value: string) => {
    setCountry(value);
    const code = currencyOfCountry(value);
    if (code) changeCurrency(code);
  };
  const update = (key: number, patch: Partial<LineDraft>) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const nextKey = () => Math.max(-1, ...lines.map((l) => l.key)) + 1;
  const add = (product: PickedProduct) => {
    // Mercadorias do mesmo pedido costumam repetir taxas e frete
    const key = nextKey();
    setLines([
      ...lines,
      {
        ...(lines.at(-1) ?? toDraft(key)), key, itemId: product.id, itemName: product.name, currentCost: product.currentCost, itemType: product.category ?? '',
        brand: '', model: '', color: '', quantity: '1', declared: '', unit: '', price: moneyInputValue(product.targetSalePrice),
      },
    ]);
    setOpen(key);
    setError(null);
    setDialogOpen(null);
  };

  const submit = async () => {
    const input: PurchaseInput = {
      orderedOn, expectedOn: expectedOn || null, originCountry: country.trim(), currency: currencyCode, supplierId: supplier?.id ?? null, origin: typedSupplier, shippingMethod: method.trim() || null,
      exchangeRate: rate ?? 0, notes: notes.trim() || null, items: parsed,
    };
    const invalid = purchaseError(input);
    setError(invalid);
    if (invalid) {
      setTab(/mercadoria/i.test(invalid) ? GOODS : GENERAL);
      const match = /^Mercadoria (\d+):/.exec(invalid);
      if (match) setOpen(lines[Number(match[1]) - 1].key);
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      const res = await savePurchaseAction(input, id);
      if (!res.ok) {
        setError(res.error);
        setSaving(false);
        return;
      }
      dialog.onSaved('Pedido salvo.', `/app/compras/${res.purchaseId}`);
    } catch {
      setError('Sem conexão. Confira na lista de compras se o pedido foi salvo antes de tentar de novo.');
      setSaving(false);
    }
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    // Data digitada pela metade não pode ser salva como vazia
    const date = generalForm.current?.querySelector<HTMLInputElement>('[data-date]:invalid');
    if (!date) return void submit();
    setTab(GENERAL);
    requestAnimationFrame(() => date.reportValidity());
  };

  const summary = (
    <>
      {totals && totals.units > 0 ? (
        <Card>
          <Row label={totals.units === 1 ? '1 unidade' : `${totals.units} unidades`} value={formatBRL(totals.cost)} strong />
          {totals.sale > 0 ? <Row label="Lucro previsto" value={formatBRL(totals.profit)} tone={totals.profit < 0 ? 'rose' : 'emerald'} /> : null}
        </Card>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
    </>
  );

  const general = (
    <>
    {panel ? <div className="mb-6"><PurchasePanel {...panel} /></div> : null}
    <form id="purchase-form" ref={generalForm} noValidate className="space-y-4" onSubmit={save}>
      <div className="grid grid-cols-2 gap-4">
        <DateField label="Data do pedido" required value={orderedOn} onChange={setOrderedOn} />
        <DateField label="Previsão de entrega" min={orderedOn} value={expectedOn} onChange={setExpectedOn} />
        <SuggestField label="País de origem" required value={country} onChange={changeCountry} suggestions={COUNTRIES} placeholder="Digite ou escolha" maxLength={60} />
        <SelectField
          label="Moeda da compra"
          value={currencyCode}
          onChange={changeCurrency}
          options={[...(currencyCode ? [] : [{ value: '', label: 'Escolha' }]), ...CURRENCIES.map((c) => ({ value: c.code, label: `${c.code} · ${c.name}` }))]}
        />
        <SelectorField
          label="Fornecedor"
          placeholder={typedSupplier ? `${typedSupplier} (não cadastrado)` : 'Selecionar fornecedor'}
          value={supplier?.name}
          onClear={() => setSupplier(null)}
        >
          {(close) => <SupplierSelect selected={supplier} onSelect={setSupplier} onClose={close} />}
        </SelectorField>
        <SuggestField label="Método de envio" value={method} onChange={setMethod} suggestions={suggestions.methods} placeholder="Avião, navio, Correios…" maxLength={80} />
      </div>
      {currency && !national ? <TextField label="Cotação do dia" required inputMode="decimal" value={rateText} onChange={(e) => setRateText(e.target.value.replace(/[^\d.,]/g, ''))} autoComplete="off" placeholder={currency.weak ? '0,035' : '5,50'} hint={`Quanto vale 1 ${currency.name} em reais`} /> : null}

      <TextAreaField label="Observações" value={notes} onChange={(e) => setNotes(e.target.value)} hint="Código de rastreio, vendedor…" maxLength={1000} />

      {summary}
    </form>
    </>
  );

  const goods = (
    <form id="purchase-goods-form" noValidate className="space-y-4" onSubmit={save}>
      <div className="space-y-3">
        {lines.map((line, index) => {
          const value = parsed[index];
          const cost = calculable(value, rate) ? lineCost(value, rate) : null;
          const expanded = open === line.key;
          const title = purchaseItemName(value) || 'Nova mercadoria';
          return (
            <div key={line.key} className="rounded-2xl border border-white/10 bg-slate-900/70">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`mercadoria-${line.key}`}
                onClick={() => setOpen(expanded ? null : line.key)}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left hover:bg-white/3"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold text-white">{index + 1}. {title}</span>
                  <span className="block truncate text-sm text-slate-400">{[types.find((t) => t.code === line.itemType)?.name ?? (line.itemId ? '' : 'Escolha o tipo'), line.color.trim(), value.quantity > 1 ? `${value.quantity} unidades` : ''].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="tabular shrink-0 text-base font-semibold text-white">{cost ? formatBRL(cost.total) : '—'}</span>
                <ChevronDown className={`h-5 w-5 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
              </button>
              {expanded ? (
                <div id={`mercadoria-${line.key}`} className="space-y-4 border-t border-white/10 p-4">
                  {line.itemId ? (
                    line.currentCost ? <p className="text-sm text-slate-400">Na entrada no estoque, o custo deste pedido substitui o valor de compra atual ({formatBRL(line.currentCost)}).</p> : null
                  ) : (
                    <>
                      <SelectField
                        label="Tipo de mercadoria"
                        value={line.itemType}
                        onChange={(itemType) => update(line.key, { itemType })}
                        options={[...(line.itemType ? [] : [{ value: '', label: 'Escolha' }]), ...itemTypeOptions(types, line.itemType)]}
                        hint="Cadastre outros tipos em Configurações"
                      />
                      <div className="grid grid-cols-2 gap-4">
                        <TextField label="Marca" value={line.brand} onChange={(e) => update(line.key, { brand: e.target.value })} autoComplete="off" maxLength={60} />
                        <TextField label="Modelo ou descrição" required value={line.model} onChange={(e) => update(line.key, { model: e.target.value })} autoComplete="off" maxLength={80} />
                        <TextField label="Cor ou detalhe" value={line.color} onChange={(e) => update(line.key, { color: e.target.value })} autoComplete="off" maxLength={80} />
                      </div>
                    </>
                  )}
                  {value.quantity > 1 ? <p className="text-sm text-slate-400">Preencha os valores de uma unidade.{line.itemId ? ' As outras são cadastradas iguais a esta na entrada no estoque.' : ''}</p> : null}
                  <div className="grid grid-cols-2 gap-4">
                    <TextField label="Quantidade" required inputMode="numeric" value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value.replace(/\D/g, '') })} autoComplete="off" />
                    <MoneyField symbol={symbol} label="Valor da mercadoria" required value={line.unit} onChange={(v) => update(line.key, { unit: v })} />
                    <MoneyField symbol={symbol} label="Frete" value={line.freight} onChange={(v) => update(line.key, { freight: v })} />
                    <SelectField
                      label="Taxa de serviço em"
                      value={line.serviceMode}
                      onChange={(mode) => update(line.key, { serviceMode: mode as LineDraft['serviceMode'], service: '' })}
                      options={[{ value: 'percent', label: 'Porcentagem' }, { value: 'fixed', label: 'Valor fixo' }]}
                    />
                    {line.serviceMode === 'percent' ? (
                      <TextField label="Taxa de serviço (%)" inputMode="decimal" value={line.service} onChange={(e) => update(line.key, { service: e.target.value.replace(/[^\d.,]/g, '') })} autoComplete="off" placeholder="0" hint={value.serviceValue > 0 && currency ? formatCurrency(value.serviceValue, currency.code) : undefined} />
                    ) : (
                      <MoneyField symbol={symbol} label="Taxa de serviço" value={line.service} onChange={(v) => update(line.key, { service: v })} />
                    )}
                    <MoneyField label={national ? 'Impostos' : 'Taxa de importação'} value={line.tax} onChange={(v) => update(line.key, { tax: v })} hint={national ? 'Se houver' : 'Em reais; dá para corrigir na chegada'} />
                    <MoneyField label="Valor de venda" value={line.price} onChange={(v) => update(line.key, { price: v })} hint="Em reais, opcional" />
                    {national ? null : <MoneyField symbol={symbol} label="Valor declarado" value={line.declared} onChange={(v) => update(line.key, { declared: v })} hint="Informado pelo enviador; não entra no custo" />}
                  </div>


                  {cost ? (
                    <div className="border-t border-white/10 pt-2">
                      <Row label="Mercadoria" value={formatBRL(cost.goods)} />
                      <Row label="Taxa de serviço" value={formatBRL(cost.service)} />
                      <Row label="Frete" value={formatBRL(cost.freight)} />
                      <Row label="Sem imposto" value={formatBRL(cost.withoutTax)} />
                      <Row label={national ? 'Impostos' : 'Taxa de importação'} value={formatBRL(cost.importTax)} />
                      <Row label={value.quantity > 1 ? 'Custo por unidade' : 'Custo total'} value={formatBRL(cost.total)} strong />
                      {cost.profit !== null ? <Row label="Lucro previsto" value={formatBRL(cost.profit)} tone={cost.profit < 0 ? 'rose' : 'emerald'} /> : null}
                    </div>
                  ) : <p className="text-sm text-slate-400">Informe a moeda e a cotação na aba Geral e o valor da mercadoria para ver o custo em reais.</p>}

                  <Button variant="ghost" className="w-full" onClick={() => { setLines(lines.filter((l) => l.key !== line.key)); setOpen(null); }}>
                    <Trash2 className="h-5 w-5" aria-hidden /> Tirar do pedido
                  </Button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {lines.length === 0 ? <p className="text-slate-400">Cadastre uma mercadoria nova ou selecione uma que já está no estoque.</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Button variant="secondary" onClick={() => setDialogOpen('new')}><Plus className="h-5 w-5" aria-hidden /> Adicionar mercadoria</Button>
        <Button variant="secondary" onClick={() => setDialogOpen('select')}><PackageSearch className="h-5 w-5" aria-hidden /> Selecionar do estoque</Button>
      </div>

      {summary}
    </form>
  );

  return (
    <>
      <PurchaseTabs id={id} general={general} goods={goods} dirty={draft !== saved} active={tab} onChange={setTab} />
      {(tab === GENERAL || tab === GOODS) && <DialogFooter><Button form={tab === GOODS ? 'purchase-goods-form' : 'purchase-form'} type="submit" loading={saving}>{saving ? 'Salvando…' : id ? `Salvar pedido ${number}` : 'Salvar pedido'}</Button></DialogFooter>}
    {dialogOpen === 'new' ? (
      <NewProductDialog
        types={types}
        onClose={() => setDialogOpen(null)}
        onCreated={add}
      />
    ) : null}
    {dialogOpen === 'select' ? <SelectProductDialog purchaseId={id} types={types} taken={lines.flatMap((l) => l.itemId ?? [])} onClose={() => setDialogOpen(null)} onSelect={add} /> : null}
    </>
  );
}
