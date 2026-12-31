'use client';

import type { CardBrand } from '@/lib/domain/finance';
import { formatPercent, type FeeDraft, type feeOf } from '@/lib/domain/finance-adjustments';
import { formatBRL, moneyInputValue } from '@/lib/format';
import { MoneyField, SelectField } from '@/components/ui/form';
import { Lockable, Toggle, flatButton } from './transaction-layout';

/** Taxa de recebimento: a da bandeira do cartão, pela tabela dela, ou o valor líquido digitado. */
export function FeeFields({
  draft,
  onChange,
  brands,
  fee,
  installments,
}: {
  draft: FeeDraft;
  onChange: (draft: FeeDraft) => void;
  /** Bandeiras da conta e da forma de pagamento escolhidas. */
  brands: CardBrand[];
  fee: ReturnType<typeof feeOf>;
  /** No lançamento futuro, as parcelas do cartão são as do lançamento. */
  installments?: number;
}) {
  const { brand } = fee;
  const adjusted = draft.net !== null;
  const charged = brand || draft.on;
  return (
    <>
      {brands.length > 0 && (
        <SelectField
          label="Bandeira"
          value={brand?.id ?? ''}
          options={[{ value: '', label: 'Sem bandeira' }, ...brands.map((b) => ({ value: b.id, label: b.name }))]}
          onChange={(brandId) => {
            const first = brands.find((b) => b.id === brandId)?.fees.findIndex((rate) => rate !== null) ?? 0;
            onChange({ ...draft, brandId, card: String(first + 1), net: null, on: false });
          }}
          hint={brand && fee.rate !== undefined ? 'Taxa da maquineta: ' + formatPercent(fee.rate) : undefined}
        />
      )}
      {brand && !installments && (
        <SelectField
          label="Parcelamento no cartão"
          required
          value={draft.card}
          options={brand.fees.flatMap((rate, i) =>
            rate === null ? [] : [{ value: String(i + 1), label: `${i + 1}x · ${formatPercent(rate)}` }]
          )}
          onChange={(card) => onChange({ ...draft, card, net: null })}
        />
      )}
      {!brand && (
        <div className="space-y-1.5">
          <span className="block text-xs font-semibold text-slate-300">Taxa de recebimento</span>
          <Toggle
            label="Taxa de recebimento"
            text="Entra menos na conta"
            value={draft.on}
            onChange={(on) => onChange({ ...draft, on, net: null })}
          />
        </div>
      )}
      {charged && (
        <div className="space-y-1.5">
          <Lockable locked={Boolean(brand) && !adjusted}>
            <MoneyField
              label="Valor líquido recebido"
              required
              value={draft.net ?? moneyInputValue(fee.net)}
              onChange={(net) => onChange({ ...draft, net })}
              hint={(draft.kind === 'discount' && !brand ? 'Desconto: ' : 'Taxa: ') + formatBRL(fee.discount)}
            />
          </Lockable>
          {brand ? (
            <button
              type="button"
              className="text-left text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
              onClick={() => onChange({ ...draft, net: adjusted ? null : moneyInputValue(fee.net) })}
            >
              {adjusted ? 'Voltar para a taxa da bandeira' : 'A maquineta cobrou outro valor? Corrigir taxa'}
            </button>
          ) : (
            <div role="radiogroup" aria-label="A diferença é" className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted-foreground">A diferença é</span>
              {(
                [
                  ['fee', 'Taxa da maquineta'],
                  ['discount', 'Desconto ao cliente'],
                ] as const
              ).map(([kind, label]) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={draft.kind === kind}
                  className={
                    flatButton +
                    ' font-normal sm:h-7 aria-checked:border-money-sale aria-checked:bg-money-sale/15 aria-checked:text-money-sale'
                  }
                  onClick={() => onChange({ ...draft, kind })}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {fee.problem && <p className="col-span-full text-xs text-rose-300">{fee.problem}</p>}
    </>
  );
}
