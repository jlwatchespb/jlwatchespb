import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Modal } from '@/components/ui/modal';
import { Alert } from '@/components/ui/layout';
import type { TransactionRow } from '@/lib/domain/finance';

export const states = {
  paid: 'Liquidada',
  reversal: 'Estorno',
  reversed: 'Estornada',
  partial: 'Parcial',
  pending: 'Pendente',
  overdue: 'Vencida',
};

export function StatusBadge({ status }: { status: TransactionRow['status'] }) {
  const color =
    status === 'paid'
      ? 'bg-money-profit/10 text-money-profit'
      : status === 'pending' || status === 'partial'
        ? 'bg-amber-400/10 text-amber-300'
        : status === 'overdue'
          ? 'bg-rose-400/10 text-rose-300'
          : 'bg-white/5 text-slate-300';
  return (
    <span
      className={
        'inline-flex items-center gap-1.5 rounded-md border border-current/25 px-2 py-1 text-xs font-semibold uppercase tracking-wider ' +
        color
      }
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {states[status]}
    </span>
  );
}

// Daqui para baixo, as peças da janela de transação: desenho do ERP Oficina com as cores do CRM.

const tones = {
  default: 'border-border bg-background text-muted-foreground',
  positive: 'border-money-profit/40 bg-money-profit/10 text-money-profit',
  warning: 'border-amber-500/40 bg-amber-500/10 text-amber-300',
  danger: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
};
export const statusTone: Record<TransactionRow['status'], keyof typeof tones> = {
  paid: 'positive',
  reversal: 'default',
  reversed: 'default',
  partial: 'warning',
  pending: 'warning',
  overdue: 'danger',
};
export function Tag({ tone = 'default', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return (
    <span
      className={
        'inline-flex min-h-6 items-center border px-2 py-1 text-[10px] font-bold uppercase tracking-[0.1em] ' + tones[tone]
      }
    >
      {children}
    </span>
  );
}

export const flatButton =
  'inline-flex h-11 shrink-0 items-center justify-center gap-2 border border-border bg-background px-3 text-xs font-semibold ' +
  'transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50 sm:h-9';

export function TransactionWindow({
  title,
  section,
  subtitle,
  badge,
  onClose,
  busy,
  children,
}: {
  title: string;
  section: string;
  subtitle: ReactNode;
  badge?: ReactNode;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  return (
    <Modal
      full
      title={title}
      onClose={onClose}
      busy={busy}
      className="transaction-window"
      renderHeader={(heading) => (
        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-money-sale">Central financeira · {section}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {heading}
            {badge}
          </div>
          <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground sm:text-sm">{subtitle}</p>
        </div>
      )}
    >
      {children}
    </Modal>
  );
}

export function TransactionBody({ children, hidden }: { children: ReactNode; hidden?: boolean }) {
  return (
    <div
      hidden={hidden}
      className="sheet-body min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden overscroll-contain bg-background px-4 py-4 sm:px-6 sm:py-5"
    >
      {children}
    </div>
  );
}

export function TransactionFooter({ error, children }: { error?: string; children: ReactNode }) {
  return (
    <footer className="shrink-0 space-y-2 border-t border-border bg-card px-4 py-3 sm:px-6 sm:py-4">
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end sm:gap-3">{children}</div>
    </footer>
  );
}

/** Bloco de campos do formulário. */
export function Section({
  icon: Icon,
  eyebrow,
  title,
  hint,
  action,
  children,
}: {
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 border border-border bg-card shadow-sm">
      <header className="flex flex-col gap-3 border-b border-border bg-muted/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center border border-border bg-background text-money-sale">
            <Icon className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="text-[9px] font-bold uppercase tracking-[0.16em] text-muted-foreground">{eyebrow}</p>
            <h3 className="mt-0.5 text-sm font-bold uppercase tracking-[0.06em]">{title}</h3>
            {hint && <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</p>}
          </div>
        </div>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

/** Cartão das abas de consulta. */
export function Card({
  icon: Icon,
  title,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 border border-border bg-card shadow-sm">
      <header className="flex min-h-11 items-center justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2">
        <h3 className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.1em]">
          <Icon className="size-3.5 shrink-0" aria-hidden />
          {title}
        </h3>
        {action}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Info({ label, wide, children }: { label: string; wide?: boolean; children?: ReactNode }) {
  return (
    <div className={'min-w-0 space-y-1' + (wide ? ' sm:col-span-2' : '')}>
      <dt className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">{label}</dt>
      <dd className="text-sm font-semibold wrap-anywhere">{children || '—'}</dd>
    </div>
  );
}
export const infoGrid = 'grid gap-4 sm:grid-cols-2';

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="border border-dashed border-border bg-muted/20 px-4 py-10 text-center text-sm text-muted-foreground">
      {children}
    </div>
  );
}

const fields = 'grid min-w-0 items-start gap-x-4 gap-y-5 [&>*]:min-w-0 ';
export const fieldGrid = fields + 'sm:grid-cols-3';
export const fieldPairs = fields + 'sm:grid-cols-2';

/** Campo que não pode mudar aqui: ganha o cadeado ao lado do nome. O motivo vai no `hint` do campo. */
export function Lockable({ locked, children }: { locked: boolean; children: ReactNode }) {
  return (
    <fieldset disabled={locked} data-locked={locked || undefined}>
      {children}
    </fieldset>
  );
}

export function Toggle({
  id,
  label,
  value,
  onChange,
  disabled,
  text,
  bare,
}: {
  id?: string;
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  text?: string;
  /** Sem moldura, para o cabeçalho da seção. */
  bare?: boolean;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={value}
      disabled={disabled}
      onClick={() => onChange(!value)}
      className={
        'flex min-h-11 items-center gap-2 text-xs font-medium sm:min-h-10 ' +
        (bare ? 'shrink-0 flex-row-reverse justify-end font-semibold' : 'w-full border border-border bg-muted/20 px-3')
      }
    >
      <span
        aria-hidden
        className={
          'flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ' +
          (value ? 'bg-money-sale' : 'bg-white/20')
        }
      >
        <span
          className={'size-4 rounded-full shadow-sm transition-transform ' + (value ? 'translate-x-4 bg-black' : 'bg-white')}
        />
      </span>
      {bare ? (
        label
      ) : (
        <span className={'uppercase text-muted-foreground' + (value ? '' : ' opacity-60')}>{text ?? label}</span>
      )}
    </button>
  );
}
