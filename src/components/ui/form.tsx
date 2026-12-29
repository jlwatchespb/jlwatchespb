'use client';
// Campos de formulário: label sempre visível, texto 16px (iPhone não dá zoom), erro ligado por aria-describedby.
// As regras de preenchimento (required, minLength…) são as do HTML, mas quem mostra o aviso é o próprio campo.
import { useId, useRef, useState, type ComponentProps, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { leftBy, Popover } from './popover';
import { filterOptions, fold, moveActive, OptionList, Select, type Option } from './select';

export const inputBase =
  'w-full min-w-0 rounded-xl border border-white/10 bg-slate-900/80 px-4 text-base text-white placeholder-slate-500 ' +
  'transition-colors focus:border-emerald-400 aria-[invalid=true]:border-rose-400';
export const singleLineHeight = 'h-12 min-h-12';

function invalidMessage(field: HTMLInputElement | HTMLTextAreaElement, empty: string): string {
  const { validity } = field;
  if (validity.customError) return field.validationMessage;
  if (validity.valueMissing) return empty;
  if (validity.typeMismatch) return 'Digite um e-mail válido.';
  if (validity.tooShort) return `Use pelo menos ${field.minLength} caracteres.`;
  return 'Confira este campo.';
}

/** Troca o balão do navegador por um aviso no próprio campo, que some quando o valor muda. */
export function useInvalid(value: unknown, empty = 'Preencha este campo.') {
  const [invalid, setInvalid] = useState<{ text: string; value: unknown } | null>(null);
  return {
    message: invalid && invalid.value === value ? invalid.text : null,
    clear: () => setInvalid(null),
    onInvalid: (e: FormEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      e.preventDefault();
      const field = e.currentTarget;
      setInvalid({ text: invalidMessage(field, empty), value });
      if (!field.form || field.form.querySelector('input:invalid, textarea:invalid') === field) field.focus();
    },
  };
}

export function Field({
  label,
  icon,
  hint,
  error,
  required,
  children,
  id,
}: {
  label: string;
  icon?: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  id: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-slate-300">
        {icon ? <span aria-hidden className="mr-2 inline-block align-[-3px] [&>svg]:size-4">{icon}</span> : null}
        {label}
        {required ? <span className="text-emerald-400" aria-hidden> *</span> : null}
      </label>
      {children}
      {hint && !error ? <p id={`${id}-hint`} className="text-sm text-slate-500">{hint}</p> : null}
      {error ? <p id={`${id}-error`} role="alert" className="text-sm text-rose-300">{error}</p> : null}
    </div>
  );
}

type TextProps = Omit<ComponentProps<'input'>, 'id'> & { label: string; icon?: ReactNode; hint?: ReactNode; error?: string | null };

/** `action`: botão de 44px dentro do campo, à direita (ex.: buscar CEP). */
export function TextField({ label, icon, hint, error, required, action, className = '', ...props }: TextProps & { action?: ReactNode }) {
  const id = useId();
  const check = useInvalid(props.value);
  error ||= check.message;
  const input = (
    <input
      id={id}
      required={required}
      onInvalid={check.onInvalid}
      onInput={check.clear}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
      className={`${inputBase} ${singleLineHeight} ${action ? 'pr-12' : ''} ${className}`}
      {...props}
    />
  );
  return (
    <Field label={label} icon={icon} hint={hint} error={error} required={required} id={id}>
      {action ? (
        <div className="relative">
          {input}
          <div className="absolute inset-y-0 right-0.5 flex items-center">{action}</div>
        </div>
      ) : (
        input
      )}
    </Field>
  );
}

/** Texto livre com sugestões (fornecedor, país…): dá para escolher da lista ou digitar algo novo. */
export function SuggestField({
  label,
  hint,
  error,
  required,
  suggestions,
  value,
  onChange,
  ...props
}: Omit<TextProps, 'value' | 'onChange' | 'icon'> & { suggestions: string[]; value: string; onChange: (value: string) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [active, setActive] = useState(-1);
  const check = useInvalid(value);
  error ||= check.message;
  const all: Option[] = suggestions.map((s) => ({ value: s, label: s }));
  // Só filtra enquanto se digita: com uma opção já escolhida, abrir mostra a lista inteira
  const chosen = all.findIndex((o) => fold(o.label) === fold(value));
  const shown = filtering || chosen < 0 ? filterOptions(all, value) : all;
  const visible = open && shown.length > 0;

  const show = () => {
    setFiltering(false);
    setActive(chosen);
    setOpen(true);
  };
  const pick = (option: Option) => {
    setOpen(false);
    onChange(option.value);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (!visible) {
      if (e.key === 'ArrowDown' && shown.length) {
        e.preventDefault();
        show();
      }
      return;
    }
    const next = moveActive(e.key, active, shown.length);
    if (next !== null) {
      e.preventDefault();
      setActive(next);
    } else if (e.key === 'Enter' && shown[active]) {
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <Field label={label} hint={hint} error={error} required={required} id={id}>
      <div onKeyDown={onKeyDown} onBlur={(e) => leftBy(e) && setOpen(false)}>
        <input
          ref={input}
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={visible}
          aria-controls={visible ? `${id}-list` : undefined}
          aria-activedescendant={visible && shown[active] ? `${id}-list-${active}` : undefined}
          autoComplete="off"
          required={required}
          onInvalid={check.onInvalid}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={`${inputBase} ${singleLineHeight}`}
          {...props}
          value={value}
          onClick={show}
          onChange={(e) => {
            onChange(e.target.value);
            setFiltering(true);
            setActive(-1);
            setOpen(true);
          }}
        />
        {visible ? (
          <Popover anchor={input} onClose={() => setOpen(false)} className="flex max-h-72 flex-col">
            <OptionList id={`${id}-list`} options={shown} active={active} selected={value} onActive={setActive} onPick={pick} />
          </Popover>
        ) : null}
      </div>
    </Field>
  );
}

/** Dinheiro: guarda o texto digitado; quem usa converte com parseMoneyInput. `symbol` troca o R$ (ex.: ¥). */
export function MoneyField({
  label,
  value,
  onChange,
  hint,
  error,
  required,
  autoFocus,
  placeholder = '0',
  name,
  symbol = 'R$',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  name?: string;
  symbol?: string;
}) {
  const id = useId();
  const check = useInvalid(value, 'Informe o valor.');
  error ||= check.message;
  return (
    <Field label={label} hint={hint} error={error} required={required} id={id}>
      <div className="relative">
        <span aria-hidden className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-base font-semibold text-slate-400">
          {symbol}
        </span>
        <input
          id={id}
          name={name}
          inputMode="decimal"
          autoComplete="off"
          required={required}
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d.,]/g, ''))}
          onInvalid={check.onInvalid}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={`${inputBase} ${singleLineHeight} tabular ${symbol.length > 2 ? 'pl-16' : 'pl-12'} text-lg font-semibold`}
        />
      </div>
    </Field>
  );
}

export function TextAreaField({ label, hint, error, required, className = '', ...props }: Omit<ComponentProps<'textarea'>, 'id'> & { label: string; hint?: ReactNode; error?: string | null }) {
  const id = useId();
  const check = useInvalid(props.value);
  error ||= check.message;
  return (
    <Field label={label} hint={hint} error={error} required={required} id={id}>
      <textarea
        id={id}
        rows={3}
        required={required}
        onInvalid={check.onInvalid}
        onInput={check.clear}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        className={`${inputBase} field-sizing-content min-h-24 resize-none py-3 ${className}`}
        {...props}
      />
    </Field>
  );
}

export function SelectField({
  label,
  hint,
  error,
  required,
  options,
  value,
  onChange,
  disabled,
  className = '',
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  options: Option[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const id = useId();
  const check = useInvalid(value, 'Escolha uma opção.');
  error ||= check.message;
  return (
    <Field label={label} hint={hint} error={error} required={required} id={id}>
      <Select
        id={id}
        value={value}
        options={options}
        onChange={onChange}
        required={required}
        disabled={disabled}
        invalid={!!error}
        describedBy={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        onInvalid={check.onInvalid}
        className={`${inputBase} ${singleLineHeight} pr-3 ${className}`}
      />
    </Field>
  );
}

export function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 text-base text-slate-200">
      <span className="relative grid size-5 shrink-0">
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer size-5 cursor-pointer appearance-none rounded-md border border-white/30 bg-white/5 transition-colors checked:border-white checked:bg-white"
        />
        <Check aria-hidden strokeWidth={3} className="pointer-events-none absolute inset-0 m-auto size-3.5 text-black opacity-0 peer-checked:opacity-100" />
      </span>
      {label}
    </label>
  );
}

/** Escolha única em botões grandes (radio group acessível). */
export function Choice<T extends string>({
  label,
  value,
  onChange,
  options,
  columns = 2,
}: {
  label: string;
  value: T | null;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; description?: string; /** Cor da bolinha ao lado do nome. */ swatch?: string }>;
  columns?: 1 | 2 | 3 | 4;
}) {
  const id = useId();
  const cols = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-2 sm:grid-cols-4' }[columns];
  return (
    <fieldset className="space-y-1.5">
      <legend id={id} className="mb-1.5 block text-sm font-medium text-slate-300">{label}</legend>
      <div role="radiogroup" aria-labelledby={id} className={`grid gap-2 ${cols}`}>
        {options.map((o) => {
          const selected = value === o.value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(o.value)}
              className={`min-h-12 rounded-xl border px-3 py-2 text-left text-base transition-colors ${
                selected ? 'border-emerald-400 bg-emerald-500/15 text-white' : 'border-white/10 bg-white/3 text-slate-300 hover:bg-white/6'
              }`}
            >
              <span className="block font-semibold">
                {o.swatch ? <span aria-hidden className="mr-2 inline-block size-2.5 rounded-full" style={{ background: o.swatch }} /> : null}
                {o.label}
              </span>
              {o.description ? <span className="block text-sm text-slate-400">{o.description}</span> : null}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
