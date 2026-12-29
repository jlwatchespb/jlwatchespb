// Campos que cada tipo de mercadoria pede: definição (Configurações), leitura do que foi digitado e apresentação.
// Na tela todo valor é texto; no banco fica número, sim/não ou texto, em items.attributes.
// "marca" e "modelo" ficam nas colunas brand/model, que as compras e as buscas também usam.

import { COLORS } from '@/lib/colors';

export const FIELD_KINDS = [
  { value: 'texto', label: 'Texto' },
  { value: 'numero', label: 'Número' },
  { value: 'booleano', label: 'Sim ou não' },
  { value: 'cor', label: 'Cor' },
  { value: 'medida', label: 'Medida' },
  { value: 'lista', label: 'Lista de opções' },
] as const;
export type FieldKind = (typeof FIELD_KINDS)[number]['value'];

export interface ItemField {
  /** Identifica o valor na mercadoria; não muda quando o campo é renomeado. */
  key: string;
  label: string;
  kind: FieldKind;
  /** Número e medida: casas depois da vírgula e total de dígitos. */
  decimals?: number;
  digits?: number;
  /** Medida: atm, mm, g… */
  unit?: string;
  /** Lista: as opções. Medida: valores sugeridos, só números. */
  options?: string[];
}

export type FieldValue = string | number | boolean;
export type FieldValues = Record<string, FieldValue>;

/** Mercadoria sem tipo escolhido. */
export const BASE_FIELDS: ItemField[] = [
  { key: 'marca', label: 'Marca', kind: 'texto' },
  { key: 'modelo', label: 'Modelo', kind: 'texto' },
];

export const MAX_FIELDS = 40;
export const MAX_DIGITS = 15;
export const MAX_DECIMALS = 4;
export const MAX_OPTIONS = 60;
const MAX_TEXT = 120;

const squash = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const fold = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const isNumeric = (kind: FieldKind) => kind === 'numero' || kind === 'medida';
type NumberRule = Pick<ItemField, 'decimals' | 'digits'>;

/** Nomes sem espaço sobrando, sem vazios e sem repetição (maiúsculas e acentos não contam). */
export function uniqueNames(input: unknown): string[] {
  const names: string[] = [];
  for (const name of Array.isArray(input) ? input.map(squash) : []) {
    if (name && !names.some((n) => fold(n) === fold(name))) names.push(name);
  }
  return names;
}

// ------------------------------------------------------------------ definição

function newKey(label: string, taken: Set<string>): string {
  const base = fold(label).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'campo';
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
  return key;
}

/** Confere os campos de um tipo e dá uma chave aos novos (`key` vazia). */
export function cleanFields(input: ItemField[]): { ok: true; fields: ItemField[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length > MAX_FIELDS) return { ok: false, error: `Um tipo aceita até ${MAX_FIELDS} campos.` };
  const taken = new Set(input.map((f) => f?.key).filter(Boolean));
  const keys = new Set<string>();
  const labels = new Set<string>();
  const fields: ItemField[] = [];
  for (const [i, raw] of input.entries()) {
    const fail = (error: string) => ({ ok: false as const, error: `Campo ${i + 1}: ${error}` });
    const label = squash(raw?.label);
    const kind = FIELD_KINDS.find((k) => k.value === raw?.kind)?.value;
    if (!label) return fail('informe o nome.');
    if (label.length > 40) return fail('o nome vai até 40 letras.');
    if (labels.has(fold(label))) return fail(`já existe outro campo chamado “${label}”.`);
    if (!kind) return fail('escolha o tipo do campo.');
    const key = raw.key || newKey(label, taken);
    if (!/^[a-z0-9_]{1,40}$/.test(key) || keys.has(key)) return fail('não consegui identificar este campo. Remova e adicione de novo.');
    labels.add(fold(label));
    taken.add(key);
    keys.add(key);

    const field: ItemField = { key, label, kind };
    if (isNumeric(kind)) {
      const { decimals = 0, digits = 6 } = raw;
      if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) return fail(`use de 0 a ${MAX_DECIMALS} casas decimais.`);
      if (!Number.isInteger(digits) || digits < 1 || digits > MAX_DIGITS) return fail(`use de 1 a ${MAX_DIGITS} dígitos.`);
      if (digits <= decimals) return fail('o total de dígitos precisa ser maior que as casas decimais.');
      Object.assign(field, { decimals, digits });
    }
    if (kind === 'medida') {
      field.unit = squash(raw.unit);
      if (!field.unit) return fail('informe a unidade da medida.');
      if (field.unit.length > 12) return fail('a unidade vai até 12 letras.');
    }
    if (kind === 'lista' || kind === 'medida') {
      field.options = uniqueNames(raw.options);
      for (const option of field.options) {
        if (option.length > 60) return fail('cada opção vai até 60 letras.');
        if (kind === 'medida') {
          const parsed = parseField(field, option);
          if (!parsed.ok) return fail(`o valor sugerido “${option}” não cabe na medida.`);
        }
      }
      if (kind === 'lista' && field.options.length === 0) return fail('adicione pelo menos uma opção.');
      if (field.options.length > MAX_OPTIONS) return fail(`use até ${MAX_OPTIONS} opções.`);
    }
    fields.push(field);
  }
  return { ok: true, fields };
}

/** Maior número que cabe no campo: mostra na prática o que os limites significam. */
export function largestNumber({ decimals = 0, digits = 6 }: NumberRule): string {
  return '9'.repeat(Math.max(1, digits - decimals)) + (decimals ? `,${'9'.repeat(decimals)}` : '');
}

// ------------------------------------------------------------------ valores

/** Enquanto se digita: só deixa entrar o que cabe no campo. */
export function maskNumber({ decimals = 0, digits = 6 }: NumberRule, raw: string): string {
  let text = raw.replace(/[^\d.,]/g, '');
  // "1.500,5" colado: o ponto separa milhar; sozinho, vale como vírgula (teclado de celular)
  text = text.includes(',') || !decimals ? text.replace(/\./g, '') : text.replace('.', ',').replace(/\./g, '');
  const [whole, ...rest] = text.split(',');
  const integer = whole.slice(0, digits - decimals);
  return decimals && rest.length ? `${integer || '0'},${rest.join('').slice(0, decimals)}` : integer;
}

/** Texto digitado → valor gravado; vazio vira null. `current` é o valor já gravado, aceito mesmo que a opção tenha saído da lista. */
export function parseField(field: ItemField, text: string, current?: FieldValue): { ok: true; value: FieldValue | null } | { ok: false; error: string } {
  const value = squash(text);
  const fail = (error: string) => ({ ok: false as const, error: `${field.label}: ${error}` });
  if (!value) return { ok: true, value: null };
  if (isNumeric(field.kind)) {
    const { decimals = 0, digits = 6 } = field;
    const match = /^(\d+)(?:,(\d*))?$/.exec(value);
    if (!match) return fail('digite só números.');
    if ((match[2] ?? '').length > decimals) return fail(decimals ? `use até ${decimals} casas decimais.` : 'não usa casas decimais.');
    if (match[1].replace(/^0+/, '').length > digits - decimals) return fail(`o maior número aceito é ${largestNumber(field)}.`);
    return { ok: true, value: Number(value.replace(',', '.')) };
  }
  if (field.kind === 'booleano') return value === 'sim' || value === 'nao' ? { ok: true, value: value === 'sim' } : fail('responda sim ou não.');
  if (value.length > MAX_TEXT) return fail(`use até ${MAX_TEXT} letras.`);
  const known = field.kind === 'lista' ? field.options ?? [] : field.kind === 'cor' ? COLORS.map((c) => c.name) : null;
  if (known && !known.includes(value) && value !== current) return fail('escolha uma opção da lista.');
  return { ok: true, value };
}

/** Valor gravado → texto do campo. Valor que não serve mais para o campo (ele mudou de tipo) aparece vazio. */
export function fieldText(field: ItemField, value: FieldValue | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'boolean' ? (value ? 'Sim' : 'Não') : typeof value === 'number' ? String(value).replace('.', ',') : value;
  if (field.kind === 'booleano') return { Sim: 'sim', Não: 'nao' }[text] ?? '';
  if (isNumeric(field.kind)) return /^\d+(,\d+)?$/.test(text) ? text : '';
  return text;
}

/** Como o valor aparece para leitura: "10 atm", "Sim", "Azul". */
export function formatField(field: ItemField, value: FieldValue | null | undefined): string {
  const text = fieldText(field, value);
  if (!text) return '';
  if (field.kind === 'booleano') return text === 'sim' ? 'Sim' : 'Não';
  return field.kind === 'medida' ? `${text} ${field.unit}` : text;
}

// ------------------------------------------------------------------ colunas do banco

interface ItemColumns {
  brand: string | null;
  model: string | null;
  attributes: FieldValues | null;
}

export function valuesOf({ brand, model, attributes }: ItemColumns): FieldValues {
  return { ...attributes, ...(brand ? { marca: brand } : {}), ...(model ? { modelo: model } : {}) };
}

/** Lê o que foi digitado nos campos do tipo. O que não é do tipo, ou não veio, fica como estava. */
export function columnsFrom(fields: ItemField[], texts: Record<string, string>, before?: ItemColumns): { ok: true; columns: Partial<ItemColumns> } | { ok: false; error: string } {
  const current = before ? valuesOf(before) : {};
  const attributes: FieldValues = { ...before?.attributes };
  const columns: Partial<ItemColumns> = { attributes };
  for (const field of fields) {
    const text = texts[field.key];
    if (typeof text !== 'string') continue;
    const parsed = parseField(field, text, current[field.key]);
    if (!parsed.ok) return parsed;
    if (field.key === 'marca' || field.key === 'modelo') {
      columns[field.key === 'marca' ? 'brand' : 'model'] = parsed.value === null ? null : fieldText({ ...field, kind: 'texto' }, parsed.value);
    } else if (parsed.value === null) delete attributes[field.key];
    else attributes[field.key] = parsed.value;
  }
  return { ok: true, columns };
}
