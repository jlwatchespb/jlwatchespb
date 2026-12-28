'use client';
// Pedido de importação: dados do pedido + vários relógios. O custo em reais aparece enquanto digita,
// com a mesma conta que a entrada no estoque usa.
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { savePurchaseAction } from '@/app/actions/purchases';
import { lineCost, purchaseError, purchaseTotals, serviceFromPercent, type PurchaseInput, type PurchaseLine } from '@/lib/domain/purchases';
import { formatBRL, formatYen, moneyInputValue, parseMoneyInput, parsePercentInput, parseRateInput } from '@/lib/format';
import { Alert, Card, Row, SectionTitle } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { DateField, MoneyField, SelectField, TextAreaField, TextField } from '@/components/ui/form';

/** Sugestões tiradas dos pedidos anteriores. */
export interface PurchaseSuggestions {
  origins: string[];
  methods: string[];
  payers: string[];
  origin: string;
  method: string;
  line: Pick<PurchaseLine, 'servicePercent' | 'serviceYen' | 'freightYen' | 'importTax'> | null;
}

interface LineDraft {
  key: number;
  brand: string;
  model: string;
  color: string;
  quantity: string;
  declared: string;
  watch: string;
  serviceMode: 'percent' | 'fixed';
  service: string;
  freight: string;
  tax: string;
  price: string;
  payers: Array<{ key: number; name: string; percent: string }>;
}

const percentText = (v: number) => String(v).replace('.', ',');

function toDraft(key: number, line?: Partial<PurchaseLine> | null): LineDraft {
  const percent = line?.servicePercent ?? null;
  return {
    key, brand: line?.brand ?? '', model: line?.model ?? '', color: line?.color ?? '', quantity: String(line?.quantity ?? 1),
    declared: moneyInputValue(line?.declaredYen), watch: moneyInputValue(line?.watchYen),
    serviceMode: percent === null && line?.serviceYen ? 'fixed' : 'percent',
    service: percent !== null ? percentText(percent) : moneyInputValue(line?.serviceYen || null),
    freight: moneyInputValue(line?.freightYen || null), tax: moneyInputValue(line?.importTax || null), price: moneyInputValue(line?.targetSalePrice),
    payers: (line?.payers ?? []).map((p, i) => ({ key: i, name: p.name, percent: percentText(p.percent) })),
  };
}

/** Campo vazio vira `empty`; texto que não dá para ler vira NaN e é barrado na validação. */
const amount = <T,>(raw: string, empty: T): number | T => (raw.trim() ? parseMoneyInput(raw) ?? NaN : empty);

function toLine(d: LineDraft): PurchaseLine {
  const watchYen = amount(d.watch, 0);
  const servicePercent = d.serviceMode === 'percent' && d.service.trim() ? parsePercentInput(d.service) ?? NaN : null;
  return {
    brand: d.brand.trim(), model: d.model.trim(), color: d.color.trim() || null, quantity: Number(d.quantity),
    declaredYen: amount(d.declared, null), watchYen, servicePercent,
    serviceYen: servicePercent !== null ? serviceFromPercent(watchYen, servicePercent) : d.serviceMode === 'fixed' ? amount(d.service, 0) : 0,
    freightYen: amount(d.freight, 0), importTax: amount(d.tax, 0), targetSalePrice: amount(d.price, null),
    payers: d.payers.map((p) => ({ name: p.name.trim(), percent: parsePercentInput(p.percent) ?? 0 })),
  };
}

/** Só calcula quando todos os números da linha são legíveis. */
const calculable = (l: PurchaseLine, rate: number | null): rate is number =>
  !!rate && l.watchYen > 0 && [l.watchYen, l.serviceYen, l.freightYen, l.importTax, l.targetSalePrice ?? 0, l.quantity].every(Number.isFinite);

export function PurchaseForm({ id, number, initial, suggestions, today }: { id?: string; number?: number; initial?: PurchaseInput; suggestions: PurchaseSuggestions; today: string }) {
  const router = useRouter();
  const [orderedOn, setOrderedOn] = useState(initial?.orderedOn ?? today);
  const [expectedOn, setExpectedOn] = useState(initial?.expectedOn ?? '');
  const [rateText, setRateText] = useState(initial ? percentText(initial.exchangeRate) : '');
  const [origin, setOrigin] = useState(initial ? initial.origin ?? '' : suggestions.origin);
  const [method, setMethod] = useState(initial ? initial.shippingMethod ?? '' : suggestions.method);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [lines, setLines] = useState<LineDraft[]>(() => (initial ? initial.items.map((l, i) => toDraft(i, l)) : [toDraft(0, suggestions.line)]));
  const [open, setOpen] = useState<number | null>(initial && initial.items.length > 1 ? null : 0);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const rate = parseRateInput(rateText);
  const parsed = lines.map(toLine);
  const ready = parsed.filter((l) => calculable(l, rate));
  const totals = rate ? purchaseTotals(ready, rate) : null;

  const update = (key: number, patch: Partial<LineDraft>) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const nextKey = () => Math.max(-1, ...lines.map((l) => l.key)) + 1;
  const add = () => {
    // Relógios do mesmo pedido costumam repetir taxas, frete e quem pagou
    const last = lines.at(-1);
    const key = nextKey();
    setLines([...lines, last ? { ...last, key, model: '', color: '', quantity: '1', declared: '', watch: '', price: '' } : toDraft(key, suggestions.line)]);
    setOpen(key);
  };

  const submit = async () => {
    const input: PurchaseInput = {
      orderedOn, expectedOn: expectedOn || null, origin: origin.trim() || null, shippingMethod: method.trim() || null,
      exchangeRate: rate ?? 0, notes: notes.trim() || null, items: parsed,
    };
    const invalid = purchaseError(input);
    setError(invalid);
    if (invalid) {
      const match = /^Relógio (\d+):/.exec(invalid);
      if (match) setOpen(lines[Number(match[1]) - 1].key);
      return;
    }
    setSaving(true);
    try {
      const res = await savePurchaseAction(input, id);
      if (!res.ok) {
        setError(res.error);
        setSaving(false);
        return;
      }
      router.push(`/app/compras/${res.purchaseId}`);
    } catch {
      setError('Sem conexão. Confira na lista de compras se o pedido foi salvo antes de tentar de novo.');
      setSaving(false);
    }
  };

  return (
    <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <datalist id="compras-origens">{suggestions.origins.map((o) => <option key={o} value={o} />)}</datalist>
      <datalist id="compras-envios">{suggestions.methods.map((o) => <option key={o} value={o} />)}</datalist>
      <datalist id="compras-pagadores">{suggestions.payers.map((o) => <option key={o} value={o} />)}</datalist>

      <div className="grid grid-cols-2 gap-4">
        <DateField label="Data do pedido" required value={orderedOn} onChange={(e) => setOrderedOn(e.target.value)} />
        <DateField label="Previsão de entrega" min={orderedOn} value={expectedOn} onChange={(e) => setExpectedOn(e.target.value)} />
        <TextField label="Origem" value={origin} onChange={(e) => setOrigin(e.target.value)} list="compras-origens" autoComplete="off" placeholder="RukaEnvia" maxLength={120} />
        <TextField label="Método de envio" value={method} onChange={(e) => setMethod(e.target.value)} list="compras-envios" autoComplete="off" placeholder="Air Packet" maxLength={80} />
      </div>
      <TextField label="Cotação do iene no dia" required inputMode="decimal" value={rateText} onChange={(e) => setRateText(e.target.value.replace(/[^\d.,]/g, ''))} autoComplete="off" placeholder="0,035" hint="Quanto vale 1 iene em reais" />

      <SectionTitle>Relógios do pedido</SectionTitle>
      <div className="space-y-3">
        {lines.map((line, index) => {
          const value = parsed[index];
          const cost = calculable(value, rate) ? lineCost(value, rate) : null;
          const expanded = open === line.key;
          const title = [line.brand, line.model].filter((t) => t.trim()).join(' ') || 'Novo relógio';
          return (
            <div key={line.key} className="rounded-2xl border border-white/10 bg-slate-900/70">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`relogio-${line.key}`}
                onClick={() => setOpen(expanded ? null : line.key)}
                className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left hover:bg-white/3"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold text-white">{index + 1}. {title}</span>
                  <span className="block truncate text-sm text-slate-400">{line.color || 'Sem cor'}{value.quantity > 1 ? ` · ${value.quantity} unidades` : ''}</span>
                </span>
                <span className="tabular shrink-0 text-base font-semibold text-white">{cost ? formatBRL(cost.total) : '—'}</span>
                <ChevronDown className={`h-5 w-5 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
              </button>
              {expanded ? (
                <div id={`relogio-${line.key}`} className="space-y-4 border-t border-white/10 p-4">
                  <div className="grid grid-cols-2 gap-4">
                    <TextField label="Marca" required value={line.brand} onChange={(e) => update(line.key, { brand: e.target.value })} autoComplete="off" placeholder="Seiko" maxLength={60} />
                    <TextField label="Modelo" required value={line.model} onChange={(e) => update(line.key, { model: e.target.value })} autoComplete="off" placeholder="SBTR021 Crono" maxLength={80} />
                    <TextField label="Cor" value={line.color} onChange={(e) => update(line.key, { color: e.target.value })} autoComplete="off" placeholder="Aço fundo preto" maxLength={80} />
                    <TextField label="Quantidade" required inputMode="numeric" value={line.quantity} onChange={(e) => update(line.key, { quantity: e.target.value.replace(/\D/g, '') })} autoComplete="off" />
                  </div>
                  {value.quantity > 1 ? <p className="text-sm text-slate-400">Preencha os valores de uma unidade.</p> : null}
                  <div className="grid grid-cols-2 gap-4">
                    <MoneyField symbol="¥" label="Valor do relógio" required value={line.watch} onChange={(v) => update(line.key, { watch: v })} />
                    <MoneyField symbol="¥" label="Frete" value={line.freight} onChange={(v) => update(line.key, { freight: v })} />
                    <SelectField
                      label="Taxa de serviço em"
                      value={line.serviceMode}
                      onChange={(e) => update(line.key, { serviceMode: e.target.value as LineDraft['serviceMode'], service: '' })}
                      options={[{ value: 'percent', label: 'Porcentagem' }, { value: 'fixed', label: 'Valor em iene' }]}
                    />
                    {line.serviceMode === 'percent' ? (
                      <TextField label="Taxa de serviço (%)" inputMode="decimal" value={line.service} onChange={(e) => update(line.key, { service: e.target.value.replace(/[^\d.,]/g, '') })} autoComplete="off" placeholder="15" hint={value.serviceYen > 0 ? formatYen(value.serviceYen) : undefined} />
                    ) : (
                      <MoneyField symbol="¥" label="Taxa de serviço" value={line.service} onChange={(v) => update(line.key, { service: v })} />
                    )}
                    <MoneyField label="Taxa de importação" value={line.tax} onChange={(v) => update(line.key, { tax: v })} hint="Dá para corrigir na chegada" />
                    <MoneyField label="Valor de venda" value={line.price} onChange={(v) => update(line.key, { price: v })} hint="Opcional" />
                    <MoneyField symbol="¥" label="Valor declarado" value={line.declared} onChange={(v) => update(line.key, { declared: v })} hint="Informado pelo enviador; não entra no custo" />
                  </div>

                  <PayersField line={line} onChange={(payers) => update(line.key, { payers })} />

                  {cost ? (
                    <div className="border-t border-white/10 pt-2">
                      <Row label="Relógio" value={formatBRL(cost.watch)} />
                      <Row label="Taxa de serviço" value={formatBRL(cost.service)} />
                      <Row label="Frete" value={formatBRL(cost.freight)} />
                      <Row label="Sem imposto" value={formatBRL(cost.withoutTax)} />
                      <Row label="Taxa de importação" value={formatBRL(cost.importTax)} />
                      <Row label={value.quantity > 1 ? 'Custo por unidade' : 'Custo total'} value={formatBRL(cost.total)} strong />
                      {cost.profit !== null ? <Row label="Lucro previsto" value={formatBRL(cost.profit)} tone={cost.profit < 0 ? 'rose' : 'emerald'} /> : null}
                    </div>
                  ) : <p className="text-sm text-slate-400">Informe a cotação e o valor do relógio para ver o custo em reais.</p>}

                  {lines.length > 1 ? (
                    <Button variant="ghost" className="w-full" onClick={() => { setLines(lines.filter((l) => l.key !== line.key)); setOpen(null); }}>
                      <Trash2 className="h-5 w-5" aria-hidden /> Remover este relógio
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      <Button variant="secondary" className="w-full" onClick={add}><Plus className="h-5 w-5" aria-hidden /> Adicionar relógio</Button>

      <TextAreaField label="Observações" value={notes} onChange={(e) => setNotes(e.target.value)} hint="Código de rastreio, vendedor…" maxLength={1000} />

      {totals && totals.units > 0 ? (
        <Card>
          <Row label={totals.units === 1 ? '1 relógio' : `${totals.units} relógios`} value={formatBRL(totals.cost)} strong />
          {totals.sale > 0 ? <Row label="Lucro previsto" value={formatBRL(totals.profit)} tone={totals.profit < 0 ? 'rose' : 'emerald'} /> : null}
          {totals.payers.map((p) => <Row key={p.name} label={`${p.name} pagou`} value={formatBRL(p.amount)} />)}
        </Card>
      ) : null}

      {error ? <Alert>{error}</Alert> : null}
      <Button type="submit" size="lg" className="w-full" loading={saving}>{id ? `Salvar pedido ${number}` : 'Salvar pedido'}</Button>
    </form>
  );
}

function PayersField({ line, onChange }: { line: LineDraft; onChange: (payers: LineDraft['payers']) => void }) {
  const sum = line.payers.reduce((acc, p) => acc + (parsePercentInput(p.percent) ?? 0), 0);
  const add = () => onChange([...line.payers, { key: Math.max(-1, ...line.payers.map((p) => p.key)) + 1, name: '', percent: percentText(Math.max(0, Math.round((100 - sum) * 100) / 100)) }]);
  const set = (key: number, patch: Partial<LineDraft['payers'][number]>) => onChange(line.payers.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  return (
    <fieldset className="space-y-3 rounded-2xl border border-white/10 bg-white/3 p-4">
      <legend className="sr-only">Quem pagou a compra</legend>
      <p aria-hidden className="text-base font-semibold text-white">Quem pagou a compra</p>
      {line.payers.map((p, i) => (
        <div key={p.key} className="grid grid-cols-[1fr_5.5rem_auto] items-end gap-2">
          <TextField label={`Pessoa ${i + 1}`} value={p.name} onChange={(e) => set(p.key, { name: e.target.value })} list="compras-pagadores" autoComplete="off" maxLength={80} />
          <TextField label="%" inputMode="decimal" value={p.percent} onChange={(e) => set(p.key, { percent: e.target.value.replace(/[^\d.,]/g, '') })} autoComplete="off" />
          <button type="button" aria-label={`Remover pessoa ${i + 1}`} onClick={() => onChange(line.payers.filter((x) => x.key !== p.key))} className="inline-flex h-12 w-11 items-center justify-center rounded-full text-slate-400 hover:bg-white/5 hover:text-rose-300">
            <Trash2 className="h-5 w-5" aria-hidden />
          </button>
        </div>
      ))}
      {line.payers.length > 0 && Math.round(sum * 100) !== 10_000 ? <p role="status" className="text-sm text-amber-200">A soma está em {percentText(Math.round(sum * 100) / 100)}%. Precisa dar 100%.</p> : null}
      <Button variant="secondary" size="sm" className="w-full" onClick={add}><Plus className="h-4 w-4" aria-hidden /> Adicionar pessoa</Button>
    </fieldset>
  );
}
