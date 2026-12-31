'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { financeCommand } from '@/app/actions/finance';
import { choices, defaultId, type CardBrand, type FinanceOption } from '@/lib/domain/finance';
import { formatPercent } from '@/lib/domain/finance-adjustments';
import { formatBRL, moneyInputValue, parseMoneyInput, parsePercentInput } from '@/lib/format';
import { Modal } from '@/components/ui/modal';
import { Alert } from '@/components/ui/layout';
import { Checkbox, SelectField, TextField } from '@/components/ui/form';
import { Button } from '@/components/ui/button';

const groups = {
  account: 'Contas bancárias e caixa',
  category: 'Categorias',
  method: 'Formas de pagamento',
  chart: 'Plano de contas',
  cost_center: 'Centros de custo',
  document_type: 'Tipos de documento',
  brand: 'Bandeiras de cartão',
};
const types: Record<keyof typeof groups, string> = {
  account: 'Nova conta',
  category: 'Nova categoria',
  method: 'Nova forma de pagamento',
  chart: 'Novo plano de conta',
  cost_center: 'Novo centro de custo',
  document_type: 'Novo tipo de documento',
  brand: 'Nova bandeira',
};
type Kind = FinanceOption['kind'];
type Editor = { kind: Kind; option?: FinanceOption } | { kind: 'brand'; brand?: CardBrand };
const editing = (kind: Editor['kind']) => types[kind].replace(/^Nov[ao]/, 'Editar');
/** Cadastros novos podem ser do masculino: “Inativo”. */
const activeLabel = (kind: Editor['kind']) => (types[kind].startsWith('Novo') ? 'Ativo' : 'Ativa');
const MAX_CARD = 24;

export function FinanceSettings({ options, brands }: { options: FinanceOption[]; brands: CardBrand[] }) {
  const [editor, setEditor] = useState<Editor>();
  const [kind, setKind] = useState<Editor['kind']>('account');
  const nameOf = (id: string) => options.find((o) => o.id === id)?.name;
  return (
    <section className="space-y-5">
      <div className="flex flex-wrap gap-x-5 border-b border-white/10">
        {(Object.keys(groups) as Editor['kind'][]).map((k) => (
          <button
            type="button"
            key={k}
            aria-pressed={kind === k}
            className="min-h-11 border-b-2 border-transparent text-sm font-medium text-slate-400 aria-pressed:border-emerald-400 aria-pressed:text-white"
            onClick={() => setKind(k)}
          >
            {groups[k]}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-400">
          {kind === 'brand'
            ? 'A taxa é sugerida ao receber por esta conta e forma de pagamento.'
            : 'Ao desativar, o histórico é preservado.'}
        </p>
        <Button onClick={() => setEditor({ kind })}>
          <Plus size={18} />
          {types[kind]}
        </Button>
      </div>
      <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 px-4">
        {(kind === 'brand' ? brands : options.filter((o) => o.kind === kind)).length === 0 && (
          <li className="py-8 text-center text-sm text-slate-400">Nenhum cadastro ainda.</li>
        )}
        {kind === 'brand' &&
          brands.map((brand) => (
            <li key={brand.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1 basis-36">
                <p className="font-medium wrap-anywhere">
                  {brand.name} {!brand.active && <span className="text-xs text-slate-400">Inativa</span>}
                </p>
                <p className="text-sm text-slate-400">
                  {nameOf(brand.account_id)} · {nameOf(brand.method_id)}
                </p>
                <p className="text-sm text-slate-400 tabular-nums">
                  {brand.fees.flatMap((fee, i) => (fee === null ? [] : [`${i + 1}x ${formatPercent(fee)}`])).join(' · ')}
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setEditor({ kind, brand })}
                aria-label={'Editar ' + brand.name}
              >
                <Pencil size={15} />
                Editar
              </Button>
            </li>
          ))}
        {options
          .filter((o) => o.kind === kind)
          .map((o) => (
            <li key={o.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1 basis-36">
                <p className="font-medium wrap-anywhere">
                  {o.name} {o.is_default && <span className="text-xs text-emerald-300">Padrão</span>}
                  {!o.active && <span className="text-xs text-slate-400">{activeLabel(o.kind).replace('At', 'Inat')}</span>}
                </p>
                {o.kind === 'chart' && (
                  <p className="text-sm text-slate-400">{o.direction === 'IN' ? 'Receita' : 'Despesa'}</p>
                )}
                {kind === 'account' && (
                  <p className="text-sm text-slate-400">
                    Inicial {formatBRL(o.opening_balance)} · Atual{' '}
                    <strong className="text-white">{formatBRL(o.balance)}</strong>
                  </p>
                )}
              </div>
              {kind === 'account' && (
                <Link
                  className="text-sm font-semibold text-emerald-300 hover:underline"
                  href={'/app/financeiro?conta=' + o.id}
                >
                  Ver extrato
                </Link>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setEditor({ kind: o.kind, option: o })}
                aria-label={'Editar ' + o.name}
              >
                <Pencil size={15} />
                Editar
              </Button>
            </li>
          ))}
      </ul>
      {editor?.kind === 'brand' ? (
        <BrandDialog brand={editor.brand} options={options} close={() => setEditor(undefined)} />
      ) : (
        editor && <OptionDialog {...editor} close={() => setEditor(undefined)} />
      )}
    </section>
  );
}

function OptionDialog({ kind, option, close }: { kind: Kind; option?: FinanceOption; close: () => void }) {
  const [name, setName] = useState(option?.name ?? '');
  const [direction, setDirection] = useState<string>(option?.direction ?? 'OUT');
  const [opening, setOpening] = useState(moneyInputValue(option?.opening_balance ?? 0));
  const [primary, setPrimary] = useState(option?.is_default ?? false);
  const [active, setActive] = useState(option?.active ?? true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [request] = useState(() => crypto.randomUUID());
  async function save(e: FormEvent) {
    e.preventDefault();
    const start = parseMoneyInput(opening.trim().replace(/^-/, ''));
    if (start === null || !name.trim()) return setError('Confira os campos.');
    setBusy(true);
    try {
      const result = await financeCommand({
        action: 'option',
        kind,
        id: option?.id,
        name,
        ...(kind === 'chart' && { direction }),
        active,
        is_default: primary,
        opening_balance: opening.trim().startsWith('-') ? -start : start,
        request_id: request,
      });
      if (result.error) return setError(result.error);
      toast.success('Cadastro salvo.');
      close();
    } catch {
      setError('Não foi possível confirmar o cadastro. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={option ? editing(kind) : types[kind]} onClose={close} busy={busy}>
      <form onSubmit={save} className="space-y-4">
        <TextField label="Nome" required value={name} maxLength={90} onChange={(e) => setName(e.target.value)} />
        {kind === 'chart' && (
          <SelectField
            label="Natureza"
            required
            value={direction}
            options={[
              { value: 'IN', label: 'Receita' },
              { value: 'OUT', label: 'Despesa' },
            ]}
            onChange={setDirection}
            hint="Aparece só nas transações desta natureza."
          />
        )}
        {kind === 'account' && (
          <>
            <TextField
              label="Saldo inicial em reais"
              required
              value={opening}
              onChange={(e) => setOpening(e.target.value)}
            />
            <Checkbox
              label="Conta padrão"
              checked={primary}
              onChange={(v) => {
                setPrimary(v);
                if (v) setActive(true);
              }}
            />
          </>
        )}
        {option && (
          <Checkbox
            label={activeLabel(kind)}
            checked={active}
            onChange={(v) => {
              setActive(v);
              if (!v) setPrimary(false);
            }}
          />
        )}
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={close}>
            Cancelar
          </Button>
          <Button loading={busy} type="submit">
            Salvar
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function BrandDialog({ brand, options, close }: { brand?: CardBrand; options: FinanceOption[]; close: () => void }) {
  const [name, setName] = useState(brand?.name ?? '');
  const [account, setAccount] = useState(brand?.account_id ?? defaultId(options, 'account'));
  const [method, setMethod] = useState(brand?.method_id ?? defaultId(options, 'method', 'credit_card'));
  const [fees, setFees] = useState(() =>
    Array.from({ length: Math.max(12, brand?.fees.length ?? 0) }, (_, i) => {
      const fee = brand?.fees[i];
      return fee === null || fee === undefined ? '' : String(fee).replace('.', ',');
    })
  );
  const [active, setActive] = useState(brand?.active ?? true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [request] = useState(() => crypto.randomUUID());
  async function save(e: FormEvent) {
    e.preventDefault();
    const typed = fees.map((fee) => (fee.trim() ? parsePercentInput(fee) : undefined));
    const wrong = typed.findIndex((fee) => fee === null || (fee !== undefined && fee >= 100));
    if (wrong >= 0) return setError(`Confira a taxa de ${wrong + 1}x.`);
    const last = typed.findLastIndex((fee) => fee !== undefined);
    if (!name.trim() || last < 0) return setError('Informe o nome e a taxa de pelo menos uma quantidade de parcelas.');
    setBusy(true);
    setError('');
    try {
      const result = await financeCommand({
        action: 'brand',
        id: brand?.id,
        name,
        account_id: account,
        method_id: method,
        fees: typed.slice(0, last + 1).map((fee) => fee ?? null),
        active,
        request_id: request,
      });
      if (result.error) return setError(result.error);
      toast.success('Bandeira salva.');
      close();
    } catch {
      setError('Não foi possível confirmar o cadastro. Tente novamente.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={brand ? editing('brand') : types.brand} onClose={close} busy={busy}>
      <form onSubmit={save} className="space-y-4">
        <TextField
          label="Nome"
          required
          placeholder="Ex.: Visa"
          value={name}
          maxLength={90}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label="Conta que recebe"
            required
            value={account}
            options={choices(options, 'account')}
            onChange={setAccount}
          />
          <SelectField
            label="Forma de pagamento"
            required
            value={method}
            options={choices(options, 'method')}
            onChange={setMethod}
          />
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-slate-300">Taxa por parcelamento (%)</legend>
          <p className="mt-1 mb-3 text-sm text-slate-500">Deixe em branco o que a maquineta não aceita.</p>
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
            {fees.map((fee, i) => (
              <TextField
                key={i}
                label={i + 1 + 'x'}
                inputMode="decimal"
                placeholder="—"
                value={fee}
                onChange={(e) => setFees(fees.map((v, k) => (k === i ? e.target.value : v)))}
              />
            ))}
          </div>
          {fees.length < MAX_CARD && (
            <Button
              size="sm"
              variant="ghost"
              className="mt-3"
              onClick={() => setFees([...fees, ...Array<string>(MAX_CARD - fees.length).fill('')])}
            >
              <Plus size={15} />
              Mostrar até {MAX_CARD}x
            </Button>
          )}
        </fieldset>
        {brand && <Checkbox label="Ativa" checked={active} onChange={setActive} />}
        {error && <Alert>{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={busy} onClick={close}>
            Cancelar
          </Button>
          <Button loading={busy} type="submit">
            Salvar
          </Button>
        </div>
      </form>
    </Modal>
  );
}
