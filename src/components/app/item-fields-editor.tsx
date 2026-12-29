'use client';
// Campos que o cadastro de um tipo de mercadoria pede: nome, tipo do campo, limites, opções e ordem.
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2, X } from 'lucide-react';
import { FIELD_KINDS, largestNumber, maskNumber, MAX_DECIMALS, MAX_DIGITS, MAX_FIELDS, uniqueNames, type FieldKind, type ItemField } from '@/lib/domain/item-fields';
import { Button } from '@/components/ui/button';
import { SelectField, SuggestField, TextField } from '@/components/ui/form';

/** `id` e `typing` (opção digitada e ainda não adicionada) só existem na tela; `key` vazia = campo ainda não salvo. */
export type FieldDraft = ItemField & { id: number; typing?: string };

/** Passa para a lista o que está digitado. Ao salvar também, para a última opção não se perder. */
export const addNames = (names: string[], typing: string) => uniqueNames([...names, ...typing.split(';')]);

export const addTyped = ({ typing = '', ...field }: FieldDraft): FieldDraft => (field.options ? { ...field, options: addNames(field.options, typing) } : field);

const UNITS = ['atm', 'm', 'mm', 'cm', 'g', 'kg', 'ml', 'L', 'V', 'W', 'mAh', 'GB', 'pol.', '%'];
const DECIMALS = Array.from({ length: MAX_DECIMALS + 1 }, (_, n) => ({ value: String(n), label: n ? String(n) : 'Nenhuma' }));
const DIGITS = Array.from({ length: MAX_DIGITS }, (_, n) => ({ value: String(n + 1), label: String(n + 1) }));
const DEFAULTS: Record<FieldKind, Partial<ItemField>> = {
  texto: {},
  booleano: {},
  cor: {},
  numero: { decimals: 0, digits: 6 },
  medida: { decimals: 0, digits: 4, unit: '', options: [] },
  lista: { options: [] },
};

function summary(field: ItemField): string {
  const kind = FIELD_KINDS.find((k) => k.value === field.kind)!.label;
  if (field.kind === 'numero') return `${kind} · até ${largestNumber(field)}`;
  if (field.kind === 'medida') return [kind, field.unit].filter(Boolean).join(' · ');
  if (field.kind === 'lista') return [kind, field.options?.join(', ')].filter(Boolean).join(' · ');
  return kind;
}

export function ItemFieldsEditor({ fields, onChange, open, onOpen }: { fields: FieldDraft[]; onChange: (fields: FieldDraft[]) => void; open: number | null; onOpen: (id: number | null) => void }) {
  const update = (id: number, patch: Partial<FieldDraft>) => onChange(fields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  const move = (index: number, by: 1 | -1) => {
    const next = [...fields];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange(next);
  };
  const add = () => {
    const id = Math.max(-1, ...fields.map((f) => f.id)) + 1;
    onChange([...fields, { id, key: '', label: '', kind: 'texto' }]);
    onOpen(id);
  };

  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="mb-1.5 text-base font-semibold text-white">Campos do cadastro</legend>
      <p className="text-sm text-slate-400">Aparecem, nesta ordem, ao cadastrar uma mercadoria deste tipo.</p>
      {fields.map((field, index) => {
        const expanded = open === field.id;
        const name = field.label.trim() || 'Novo campo';
        return (
          <div key={field.id} className="rounded-2xl border border-white/10 bg-slate-900/70">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={`campo-${field.id}`}
              onClick={() => onOpen(expanded ? null : field.id)}
              className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-2 text-left hover:bg-white/3"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold text-white">{index + 1}. {name}</span>
                <span className="block truncate text-sm text-slate-400">{summary(field)}</span>
              </span>
              <ChevronDown className={`h-5 w-5 shrink-0 text-slate-400 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden />
            </button>
            {expanded ? (
              <div id={`campo-${field.id}`} className="space-y-4 border-t border-white/10 p-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField label="Nome do campo" required autoFocus={!field.key} autoComplete="off" maxLength={40} value={field.label} onChange={(e) => update(field.id, { label: e.target.value })} />
                  <SelectField
                    label="Tipo do campo"
                    value={field.kind}
                    options={[...FIELD_KINDS]}
                    onChange={(kind) => onChange(fields.map((f) => (f.id === field.id ? { id: f.id, key: f.key, label: f.label, kind: kind as FieldKind, ...DEFAULTS[kind as FieldKind] } : f)))}
                    hint={field.kind === 'cor' ? 'A lista de cores já vem pronta' : undefined}
                  />
                  {field.kind === 'medida' ? (
                    <SuggestField label="Unidade" required maxLength={12} suggestions={UNITS} placeholder="atm, mm, g…" value={field.unit ?? ''} onChange={(unit) => update(field.id, { unit })} />
                  ) : null}
                </div>
                {field.kind === 'numero' || field.kind === 'medida' ? (
                  <div className="grid grid-cols-2 gap-4">
                    <SelectField
                      label="Casas decimais"
                      value={String(field.decimals)}
                      options={DECIMALS}
                      onChange={(v) => update(field.id, { decimals: Number(v), digits: Math.max(field.digits ?? 1, Number(v) + 1) })}
                    />
                    <SelectField
                      label="Máximo de dígitos"
                      value={String(field.digits)}
                      options={DIGITS.slice(field.decimals)}
                      onChange={(v) => update(field.id, { digits: Number(v) })}
                      hint={`Maior número: ${largestNumber(field)}`}
                    />
                  </div>
                ) : null}
                {field.kind === 'lista' || field.kind === 'medida' ? (
                  <OptionsField
                    label={field.kind === 'lista' ? 'Nova opção' : 'Novo valor sugerido'}
                    hint={field.kind === 'lista' ? 'Uma por vez, ou várias separadas por ponto e vírgula' : 'Opcional. Outros valores continuam aceitos no cadastro'}
                    options={field.options ?? []}
                    typing={field.typing ?? ''}
                    numeric={field.kind === 'medida'}
                    onType={(text) => update(field.id, { typing: field.kind === 'medida' ? text.split(';').map((part) => maskNumber(field, part)).join(';') : text })}
                    onAdd={() => onChange(fields.map((f) => (f.id === field.id ? addTyped(f) : f)))}
                    onRemove={(option) => update(field.id, { options: field.options?.filter((o) => o !== option) })}
                  />
                ) : null}
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" disabled={index === 0} onClick={() => move(index, -1)}>
                    <ArrowUp className="h-4 w-4" aria-hidden /> Subir
                  </Button>
                  <Button variant="secondary" size="sm" disabled={index === fields.length - 1} onClick={() => move(index, 1)}>
                    <ArrowDown className="h-4 w-4" aria-hidden /> Descer
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => { onChange(fields.filter((f) => f.id !== field.id)); onOpen(null); }}>
                    <Trash2 className="h-4 w-4" aria-hidden /> Remover campo
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
      <Button variant="secondary" className="w-full" disabled={fields.length >= MAX_FIELDS} onClick={add}>
        <Plus className="h-5 w-5" aria-hidden /> Adicionar campo
      </Button>
    </fieldset>
  );
}

export function OptionsField({ label, hint, addLabel = 'Adicionar', listLabel = 'Opções cadastradas', options, typing, numeric = false, onType, onAdd, onRemove }: {
  label: string;
  addLabel?: string;
  listLabel?: string;
  hint: string;
  options: string[];
  typing: string;
  numeric?: boolean;
  onType: (text: string) => void;
  onAdd: () => void;
  onRemove: (option: string) => void;
}) {
  return (
    <div className="space-y-3">
      <TextField
        label={label}
        hint={hint}
        autoComplete="off"
        enterKeyHint="done"
        inputMode={numeric ? 'decimal' : undefined}
        value={typing}
        onChange={(e) => onType(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onAdd();
        }}
        action={
          <button type="button" aria-label={addLabel} onMouseDown={(e) => e.preventDefault()} onClick={onAdd} className="grid size-11 place-items-center rounded-lg text-slate-300 hover:bg-white/10">
            <Plus className="size-5" aria-hidden />
          </button>
        }
      />
      {options.length ? (
        <ul aria-label={listLabel} className="flex flex-wrap gap-2">
          {options.map((option) => (
            <li key={option} className="flex min-h-11 items-center rounded-full bg-white/8 pl-4 text-base text-slate-100">
              <span className="min-w-0 break-words">{option}</span>
              <button type="button" aria-label={`Remover ${option}`} onClick={() => onRemove(option)} className="grid size-11 shrink-0 place-items-center rounded-full text-slate-400 hover:text-rose-300">
                <X className="size-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
