'use client';
// Lista de escolha da própria interface. Listas longas (cidades, países, moedas) ganham busca.
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';
import { leftBy, Popover } from './popover';

export interface Option {
  value: string;
  label: string;
  /** Fundo CSS da amostra de cor mostrada antes do nome. */
  swatch?: string;
}

const SEARCH_FROM = 10;

export const fold = (v: string) => v.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Quem começa com o texto vem antes de quem só o contém. */
export function filterOptions(options: Option[], query: string): Option[] {
  const text = fold(query);
  if (!text) return options;
  const found = options.filter((o) => fold(o.label).includes(text));
  return [...found.filter((o) => fold(o.label).startsWith(text)), ...found.filter((o) => !fold(o.label).startsWith(text))];
}

export function moveActive(key: string, active: number, count: number): number | null {
  if (key === 'ArrowDown') return Math.min(count - 1, active + 1);
  if (key === 'ArrowUp') return Math.max(0, active - 1);
  if (key === 'PageDown') return Math.min(count - 1, active + 8);
  if (key === 'PageUp') return Math.max(0, active - 8);
  return null;
}

const Swatch = ({ css }: { css: string }) => <span aria-hidden className="mr-2.5 inline-block size-4 shrink-0 rounded-full border border-white/30 align-[-2px]" style={{ background: css }} />;

export function OptionList({
  id,
  options,
  active,
  selected,
  onActive,
  onPick,
}: {
  id: string;
  options: Option[];
  active: number;
  selected?: string;
  onActive: (index: number) => void;
  onPick: (option: Option) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const item = list.current?.children[active] as HTMLElement | undefined;
    if (!item || !list.current) return;
    const { scrollTop, clientHeight } = list.current;
    if (item.offsetTop < scrollTop) list.current.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > scrollTop + clientHeight) list.current.scrollTop = item.offsetTop + item.offsetHeight - clientHeight;
  }, [active, options]);

  return (
    <ul ref={list} id={id} role="listbox" aria-label="Opções" className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain">
      {options.map((o, i) => (
        <li
          key={o.value}
          id={`${id}-${i}`}
          role="option"
          aria-selected={o.value === selected}
          onPointerMove={() => i !== active && onActive(i)}
          // O foco continua no campo
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(o)}
          className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-base ${i === active ? 'bg-white/10 text-white' : 'text-slate-200'} ${o.value ? '' : 'text-slate-400'}`}
        >
          <span className="min-w-0">
            {o.swatch ? <Swatch css={o.swatch} /> : null}
            {o.label}
          </span>
          {o.value === selected ? <Check className="size-4 shrink-0" aria-hidden /> : null}
        </li>
      ))}
    </ul>
  );
}

export function Select({
  id,
  value,
  options,
  onChange,
  label,
  display,
  required,
  disabled,
  invalid,
  describedBy,
  onInvalid,
  className = '',
  wrapperClass = '',
  popoverClass = '',
}: {
  id?: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  /** Nome acessível quando não há um <label> ligado ao `id`. */
  label?: string;
  /** Conteúdo do campo fechado, quando não é o nome da opção. */
  display?: ReactNode;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  onInvalid?: (e: FormEvent<HTMLInputElement>) => void;
  className?: string;
  wrapperClass?: string;
  popoverClass?: string;
}) {
  const listId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const typed = useRef({ text: '', at: 0 });
  const [open, setOpen] = useState(false);
  const [mouse, setMouse] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const searchable = options.length > SEARCH_FROM;
  const shown = searchable ? filterOptions(options, query) : options;
  const current = options.find((o) => o.value === value);
  const activeId = open && shown[active] ? `${listId}-${active}` : undefined;

  const show = (text = '') => {
    if (disabled) return;
    setQuery(text);
    setActive(text ? 0 : Math.max(0, options.findIndex((o) => o.value === value)));
    // No celular o teclado só sobe se a pessoa tocar na busca
    setMouse(matchMedia('(pointer: fine)').matches);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const pick = (option: Option | undefined) => {
    if (!option) return;
    close();
    if (option.value !== value) onChange(option.value);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    const inSearch = e.target !== trigger.current;
    const character = e.key.length === 1 && e.key !== ' ';
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        show();
      } else if (character && searchable) {
        e.preventDefault();
        show(e.key);
      } else if (character) {
        show();
        jump(e.key);
      }
      return;
    }
    const next = moveActive(e.key, active, shown.length);
    if (next !== null) {
      e.preventDefault();
      setActive(next);
    } else if (e.key === 'Enter' || (e.key === ' ' && !inSearch)) {
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      close();
    } else if (character && !inSearch) {
      jump(e.key);
    }
  };
  /** Digitar as primeiras letras leva até a opção. */
  const jump = (key: string) => {
    const now = Date.now();
    typed.current = { text: now - typed.current.at < 700 ? typed.current.text + key : key, at: now };
    const index = shown.findIndex((o) => fold(o.label).startsWith(fold(typed.current.text)));
    if (index >= 0) setActive(index);
  };

  return (
    <div className={`relative ${wrapperClass}`} onKeyDown={onKeyDown} onBlur={(e) => leftBy(e) && setOpen(false)}>
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={activeId}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        disabled={disabled}
        data-value={value}
        onClick={() => (open ? close() : show())}
        className={`flex items-center gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
      >
        {display ?? <span className={`min-w-0 flex-1 truncate ${value ? '' : 'text-slate-400'}`}>{current?.swatch ? <Swatch css={current.swatch} /> : null}{current?.label ?? value}</span>}
        <ChevronDown aria-hidden className={`size-5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {required ? (
        // Faz a escolha entrar na conferência de campos obrigatórios do formulário
        <input
          aria-hidden
          tabIndex={-1}
          required
          disabled={disabled}
          value={value}
          onChange={() => {}}
          onInvalid={onInvalid}
          onFocus={() => trigger.current?.focus()}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0"
        />
      ) : null}
      {open ? (
        <Popover anchor={trigger} onClose={() => setOpen(false)} className={`flex max-h-80 flex-col ${popoverClass}`}>
          {searchable ? (
            <div className="relative mb-1.5 shrink-0">
              <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                role="combobox"
                aria-label="Buscar opção"
                aria-expanded
                aria-controls={listId}
                aria-activedescendant={activeId}
                autoComplete="off"
                placeholder="Buscar…"
                data-autofocus={mouse || undefined}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                }}
                className="h-11 w-full rounded-lg border border-white/10 bg-black/30 pl-9 pr-3 text-base text-white placeholder-slate-500"
              />
            </div>
          ) : null}
          {shown.length ? (
            <OptionList id={listId} options={shown} active={active} selected={value} onActive={setActive} onPick={pick} />
          ) : (
            <p className="px-3 py-4 text-sm text-slate-400">Nada encontrado.</p>
          )}
        </Popover>
      ) : null}
    </div>
  );
}
