// Contas do campo de data, sempre em AAAA-MM-DD e sem fuso.
import { addDaysISO } from './format';

/** Digitação → dd/mm/aaaa */
export function maskDate(raw: string): string {
  const d = raw.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
}

/** "05/03/2026" (ou a data ISO colada) → "2026-03-05"; null quando incompleta ou inexistente. */
export function parseDateInput(raw: string): string | null {
  const text = raw.trim();
  const br = /^(\d{2})\/?(\d{2})\/?(\d{4})$/.exec(text);
  const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : text;
  if (!/^[12]\d{3}-\d{2}-\d{2}$/.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

/** Soma meses; 31/01 + 1 mês = último dia de fevereiro. */
export function addMonthsISO(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

/** As seis semanas exibidas para "2026-12", começando no domingo. */
export function monthGrid(month: string): string[] {
  const first = `${month}-01`;
  const start = addDaysISO(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
  return Array.from({ length: 42 }, (_, i) => addDaysISO(start, i));
}
