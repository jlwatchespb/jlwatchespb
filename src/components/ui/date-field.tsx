'use client';
// Data com calendário da própria interface. Por fora continua AAAA-MM-DD; na tela, dd/mm/aaaa.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { addDaysISO, formatDate } from '@/lib/format';
import { addMonthsISO, maskDate, monthGrid, parseDateInput } from '@/lib/calendar';
import { todayISO } from '@/lib/domain/loan-plan';
import { Field, inputBase, singleLineHeight, useInvalid } from './form';
import { leftBy, Popover } from './popover';

const WEEKDAYS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const monthName = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayName = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: 'UTC' });
const utc = (iso: string) => new Date(`${iso}T00:00:00Z`);

export function DateField({
  label,
  hint,
  error,
  required,
  value,
  onChange,
  min,
  max,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  required?: boolean;
  value: string;
  /** Recebe '' enquanto a data digitada está incompleta ou fora do permitido. */
  onChange: (value: string) => void;
  min?: string;
  max?: string;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [open, setOpen] = useState<false | 'pointer' | 'keyboard'>(false);

  // Se o valor mudou por fora, o texto pela metade não vale mais
  const text = value ? formatDate(value) : (draft ?? '');
  const typed = value ? value : parseDateInput(text);
  const problem = !text
    ? ''
    : !typed
      ? 'Data inválida. Use dia/mês/ano.'
      : min && typed < min
        ? `Escolha uma data a partir de ${formatDate(min)}.`
        : max && typed > max
          ? `Escolha uma data até ${formatDate(max)}.`
          : '';
  const check = useInvalid(text, 'Escolha uma data.');
  const shownError = error || (touched ? problem : '') || check.message;

  useEffect(() => input.current?.setCustomValidity(problem), [problem]);

  const commit = (iso: string) => {
    setDraft(null);
    setTouched(false);
    onChange(iso);
  };
  const type = (raw: string, atEnd: boolean) => {
    const iso = parseDateInput(raw);
    if (iso && !(min && iso < min) && !(max && iso > max)) return commit(iso);
    setDraft(atEnd ? maskDate(raw) : raw);
    setTouched(false);
    if (value) onChange('');
  };
  const close = () => {
    setOpen(false);
    input.current?.focus({ preventScroll: true });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (open && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (e.target === input.current && e.key === 'ArrowDown') {
      e.preventDefault();
      if (open) box.current?.querySelector<HTMLElement>('[data-day][tabindex="0"]')?.focus();
      else setOpen('keyboard');
    } else if (e.target === input.current && e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <Field label={label} hint={hint} error={shownError} required={required} id={id}>
      <div ref={box} className="relative" onKeyDown={onKeyDown} onBlur={(e) => leftBy(e) && setOpen(false)}>
        <input
          ref={input}
          id={id}
          data-date={value}
          required={required}
          inputMode="numeric"
          autoComplete="off"
          placeholder="dd/mm/aaaa"
          maxLength={10}
          value={text}
          onChange={(e) => type(e.target.value, e.target.selectionStart === e.target.value.length)}
          onBlur={() => setTouched(true)}
          onInvalid={check.onInvalid}
          // No toque quem abre é o calendário, sem o teclado por cima
          onPointerDown={(e) => {
            e.currentTarget.inputMode = e.pointerType === 'touch' ? 'none' : 'numeric';
          }}
          onClick={() => setOpen((v) => v || 'pointer')}
          aria-invalid={shownError ? true : undefined}
          aria-describedby={shownError ? `${id}-error` : hint ? `${id}-hint` : undefined}
          className={`${inputBase} ${singleLineHeight} tabular pr-12`}
        />
        <button
          type="button"
          aria-label="Abrir calendário"
          aria-expanded={!!open}
          onClick={() => (open ? close() : setOpen('keyboard'))}
          className="absolute inset-y-0 right-0.5 my-auto grid size-11 place-items-center rounded-lg text-slate-400 hover:text-white"
        >
          <CalendarDays className="size-5" aria-hidden />
        </button>
        {open ? (
          <Popover anchor={box} matchWidth={false} onClose={() => setOpen(false)} className="overflow-y-auto p-3">
            <Calendar
              value={value}
              min={min}
              max={max}
              takeFocus={open === 'keyboard'}
              onPick={(iso) => {
                close();
                commit(iso);
              }}
              onClear={required ? undefined : () => {
                close();
                commit('');
              }}
            />
          </Popover>
        ) : null}
      </div>
    </Field>
  );
}

function Calendar({ value, min, max, takeFocus, onPick, onClear }: { value: string; min?: string; max?: string; takeFocus: boolean; onPick: (iso: string) => void; onClear?: () => void }) {
  const today = todayISO();
  const clamp = (iso: string) => (min && iso < min ? min : max && iso > max ? max : iso);
  const allowed = (iso: string) => clamp(iso) === iso;
  const [cursor, setCursor] = useState(() => clamp(value || today));
  const grid = useRef<HTMLDivElement>(null);
  const follow = useRef(takeFocus);
  const month = cursor.slice(0, 7);

  useEffect(() => {
    if (follow.current) grid.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus({ preventScroll: true });
    follow.current = false;
  }, [cursor]);

  const jump = (months: number) => setCursor(clamp(addMonthsISO(cursor, months)));
  const onKeyDown = (e: KeyboardEvent) => {
    const weekday = utc(cursor).getUTCDay();
    const next: Record<string, () => string> = {
      ArrowLeft: () => addDaysISO(cursor, -1),
      ArrowRight: () => addDaysISO(cursor, 1),
      ArrowUp: () => addDaysISO(cursor, -7),
      ArrowDown: () => addDaysISO(cursor, 7),
      Home: () => addDaysISO(cursor, -weekday),
      End: () => addDaysISO(cursor, 6 - weekday),
      PageUp: () => addMonthsISO(cursor, e.shiftKey ? -12 : -1),
      PageDown: () => addMonthsISO(cursor, e.shiftKey ? 12 : 1),
    };
    if (!next[e.key]) return;
    e.preventDefault();
    follow.current = true;
    setCursor(clamp(next[e.key]()));
  };
  const arrow = (text: string, months: number, icon: ReactNode) => (
    <button
      type="button"
      aria-label={text}
      disabled={!!(months < 0 ? min && month <= min.slice(0, 7) : max && month >= max.slice(0, 7))}
      onClick={() => jump(months)}
      className="grid h-11 w-10 place-items-center rounded-lg text-slate-300 hover:bg-white/10 disabled:opacity-30 [&>svg]:size-5"
    >
      {icon}
    </button>
  );

  return (
    <div role="group" aria-label="Calendário">
      <div className="flex items-center justify-between">
        <span className="flex">
          {arrow('Ano anterior', -12, <ChevronsLeft aria-hidden />)}
          {arrow('Mês anterior', -1, <ChevronLeft aria-hidden />)}
        </span>
        <p aria-live="polite" className="text-sm font-semibold first-letter:uppercase">
          {monthName.format(utc(cursor))}
        </p>
        <span className="flex">
          {arrow('Próximo mês', 1, <ChevronRight aria-hidden />)}
          {arrow('Próximo ano', 12, <ChevronsRight aria-hidden />)}
        </span>
      </div>
      <div aria-hidden className="grid grid-cols-7 py-1 text-center text-xs text-slate-500">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div ref={grid} onKeyDown={onKeyDown} className="grid grid-cols-7">
        {monthGrid(month).map((iso) => (
          <button
            key={iso}
            type="button"
            data-day={iso}
            aria-label={dayName.format(utc(iso))}
            aria-pressed={iso === value}
            aria-current={iso === today ? 'date' : undefined}
            tabIndex={iso === cursor ? 0 : -1}
            disabled={!allowed(iso)}
            onClick={() => onPick(iso)}
            className={`tabular grid size-11 place-items-center rounded-lg text-sm hover:bg-white/10 disabled:pointer-events-none disabled:opacity-25 aria-[current=date]:border aria-[current=date]:border-white/40 aria-pressed:bg-white aria-pressed:font-semibold aria-pressed:text-black ${iso.startsWith(month) ? '' : 'text-slate-500'}`}
          >
            {Number(iso.slice(8))}
          </button>
        ))}
      </div>
      <div className="mt-1 flex justify-between">
        <button type="button" disabled={!allowed(today)} onClick={() => onPick(today)} className="min-h-11 rounded-lg px-3 text-sm font-semibold hover:bg-white/10 disabled:opacity-30">
          Hoje
        </button>
        {onClear ? (
          <button type="button" onClick={onClear} className="min-h-11 rounded-lg px-3 text-sm text-slate-400 hover:bg-white/10 hover:text-white">
            Limpar
          </button>
        ) : null}
      </div>
    </div>
  );
}
