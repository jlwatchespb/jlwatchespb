// Parcelas digitadas na tela: vencimento e valor de cada uma. Os valores ficam como texto até salvar.
import { formatBRL, moneyInputValue, parseMoneyInput } from '../format';
import { addCalendarMonthsClamped, distributeAmountAcrossInstallments, validISODate } from './installment-schedule';

export type PlanPart = { key: number; due: string; amount: string };
export const MAX_PARTS = 120;

export const cents = (value: number | null | undefined) => Math.round((value ?? 0) * 100);
const partCents = (part: PlanPart) => cents(parseMoneyInput(part.amount));
export const planTotal = (parts: PlanPart[]) => parts.reduce((sum, part) => sum + partCents(part), 0) / 100;

/** Divide o total em partes iguais; os centavos que sobram vão para as primeiras. */
export function splitEvenly(parts: PlanPart[], total: number | null): PlanPart[] {
  if (cents(total) < parts.length) return parts.map((part) => ({ ...part, amount: '' }));
  const amounts = distributeAmountAcrossInstallments(total!, parts.length);
  return parts.map((part, i) => ({ ...part, amount: moneyInputValue(amounts[i]) }));
}

/** Muda o total mantendo a proporção entre as parcelas. */
export function scaleTo(parts: PlanPart[], total: number | null): PlanPart[] {
  const current = parts.reduce((sum, part) => sum + partCents(part), 0);
  const target = cents(total);
  if (!current || target < parts.length || parts.some((part) => !partCents(part))) return splitEvenly(parts, total);
  let before = 0;
  const amounts = parts.map((part) => {
    const from = Math.round((target * before) / current);
    before += partCents(part);
    return Math.round((target * before) / current) - from;
  });
  return amounts.some((value) => value < 1)
    ? splitEvenly(parts, total)
    : parts.map((part, i) => ({ ...part, amount: moneyInputValue(amounts[i] / 100) }));
}

/** Repete o vencimento de uma parcela nas seguintes, uma por mês. O dia sobrevive ao mês curto: 31/01, 28/02, 31/03. */
export function monthlyFrom(parts: PlanPart[], index: number): PlanPart[] {
  const base = parts[index]?.due ?? '';
  if (!validISODate(base)) return parts;
  return parts.map((part, i) =>
    i <= index ? part : { ...part, due: addCalendarMonthsClamped(base, i - index, Number(base.slice(8))) }
  );
}

export function addPart(parts: PlanPart[]): PlanPart[] {
  const last = parts.at(-1)?.due ?? '';
  const due = validISODate(last) ? addCalendarMonthsClamped(last, 1, Number((parts[0].due || last).slice(8))) : '';
  return [...parts, { key: Math.max(0, ...parts.map((part) => part.key)) + 1, due, amount: '' }];
}

export function checkPlan(parts: PlanPart[], total: number | null) {
  const difference = cents(total) - parts.reduce((sum, part) => sum + partCents(part), 0);
  const problem =
    parts.length > MAX_PARTS
      ? `Um parcelamento pode ter no máximo ${MAX_PARTS} parcelas. Remova ${parts.length - MAX_PARTS}.`
      : parts.some((part) => !validISODate(part.due) || partCents(part) <= 0)
        ? 'Informe o valor e o vencimento de cada parcela.'
        : difference > 0
          ? `Faltam ${formatBRL(difference / 100)} para as parcelas fecharem em ${formatBRL(total)}.`
          : difference < 0
            ? `As parcelas somam ${formatBRL(-difference / 100)} a mais que ${formatBRL(total)}.`
            : null;
  return { difference: difference / 100, problem };
}

export const planPayload = (parts: PlanPart[]) =>
  parts.map((part) => ({ amount: parseMoneyInput(part.amount), due: part.due })).sort((a, b) => a.due.localeCompare(b.due));
