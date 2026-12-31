// Acréscimos, descontos e taxa de recebimento. As contas repetem as do banco (finance_adjustments), que decide o valor gravado.
import type { CardBrand, TransactionRow } from './finance';
import { parseMoneyInput } from '../format';
import { cents } from '../finance/installment-plan';

export type AdjustmentKind = 'interest' | 'fine' | 'surcharge' | 'discount' | 'fee';
export const adjustmentKinds: Record<AdjustmentKind, { label: string; addition: boolean }> = {
  interest: { label: 'Juros', addition: true },
  fine: { label: 'Multa', addition: true },
  surcharge: { label: 'Outro acréscimo', addition: true },
  discount: { label: 'Desconto', addition: false },
  fee: { label: 'Taxa de recebimento', addition: false },
};
export type AdjustmentLine = {
  id: string;
  user_id: string;
  created_at: string;
  removed_at: string | null;
  removed_by: string | null;
  settlement_id: string | null;
  kind: AdjustmentKind;
  mode: 'fixed' | 'percent';
  /** O que foi digitado: reais ou porcentagem. */
  informed: number;
  amount: number;
  brand_id: string | null;
  card_installments: number | null;
};

export const formatPercent = (value: number) =>
  value.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) + '%';

/** A porcentagem incide sobre o valor de face, nunca sobre o acumulado. */
export const lineAmount = (mode: AdjustmentLine['mode'], value: number, base: number) =>
  // toFixed antes de arredondar: 1,005 × 100 em ponto flutuante é 100,49999…
  mode === 'fixed' ? value : Math.round(Number(((cents(base) * value) / 100).toFixed(6))) / 100;

/** Taxa de recebimento no lançamento ou na baixa. `net` nulo: ainda não digitado, vale o calculado. */
export type FeeDraft = { on: boolean; brandId: string; card: string; net: string | null; kind: 'fee' | 'discount' };
export const emptyFee: FeeDraft = { on: false, brandId: '', card: '1', net: null, kind: 'fee' };

/** Bandeiras cadastradas para a conta e a forma de pagamento escolhidas. */
export const brandsFor = (brands: CardBrand[], account: string, method: string) =>
  brands.filter((brand) => brand.active && brand.account_id === account && brand.method_id === method);

export function feeOf(draft: FeeDraft, amount: number | null, brands: CardBrand[], installments?: number) {
  const gross = amount ?? 0;
  const brand = brands.find((b) => b.id === draft.brandId);
  if (!brand && !draft.on) return { net: gross, discount: 0 };
  const card = installments ?? Number(draft.card);
  const rate = brand ? (brand.fees[card - 1] ?? null) : null;
  if (brand && rate === null)
    return { brand, net: gross, discount: 0, problem: `${brand.name} não tem taxa cadastrada para ${card}x.` };
  const columns = brand && { brand_id: brand.id, card_installments: card };
  if (brand && rate !== null && draft.net === null) {
    const discount = lineAmount('percent', rate, gross);
    return {
      brand,
      rate,
      discount,
      net: (cents(gross) - cents(discount)) / 100,
      line: { kind: 'fee' as const, mode: 'percent' as const, value: rate, ...columns },
    };
  }
  const net = draft.net === null ? gross : (parseMoneyInput(draft.net) ?? 0);
  const discount = (cents(gross) - cents(net)) / 100;
  const problem =
    net <= 0
      ? 'Informe o valor líquido recebido.'
      : discount < 0
        ? 'O valor líquido não pode passar do valor cobrado.'
        : undefined;
  const line =
    problem || (!discount && !brand)
      ? undefined
      : { kind: brand ? ('fee' as const) : draft.kind, mode: 'fixed' as const, value: discount, ...columns };
  return { brand, rate: rate ?? undefined, net, discount, line, problem };
}

type Part = { original_value: number; added_value: number; adjusted_value: number; paid_value: number; balance: number };

/** Da face ao que entra (ou sai) da conta. `parts`: as parcelas a que a transação se refere. */
export function composition(row: Pick<TransactionRow, 'amount' | 'gross_amount' | 'realized'>, parts: Part[]) {
  const part = parts.length === 1 ? parts[0] : undefined;
  if (!part)
    return {
      face: row.gross_amount,
      added: 0,
      charged: row.gross_amount,
      discounts: (cents(row.gross_amount) - cents(row.amount)) / 100,
      paid: 0,
      open: 0,
      net: row.amount,
    };
  const { original_value: charged, added_value: added, adjusted_value: discounts } = part;
  const open = row.realized ? part.balance : 0;
  return {
    face: (cents(charged) - cents(added)) / 100,
    added,
    charged,
    discounts,
    // Na baixa, o que outras baixas da mesma parcela já pagaram; na parcela em aberto, tudo que já foi pago
    paid: (cents(charged) - cents(discounts) - cents(open) - cents(row.amount)) / 100,
    open,
    net: row.amount,
  };
}
