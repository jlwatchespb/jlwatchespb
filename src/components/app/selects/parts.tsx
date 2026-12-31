// Peças visuais dos seletores, com o desenho do ERP Oficina e as cores do CRM.
import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

const button =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all shrink-0 ' +
  'disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0';
export const primaryButton = `${button} h-9 px-3 text-xs gap-1.5 bg-primary text-primary-foreground hover:bg-primary/90 shadow-2xs`;
export const outlineButton = `${button} border border-border bg-background shadow-xs hover:bg-accent`;
export const ghostButton = `${button} hover:bg-accent`;

const tones = {
  neutral: 'bg-muted/50 border-border/60 text-muted-foreground',
  emerald: 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300',
  sky: 'bg-sky-500/10 border-sky-500/30 text-sky-300',
  amber: 'bg-amber-500/10 border-amber-500/30 text-amber-300',
  rose: 'bg-rose-500/10 border-rose-500/30 text-rose-300',
};

export function Pill({ tone = 'neutral', mono, className = 'text-[10px]', children }: { tone?: keyof typeof tones; mono?: boolean; className?: string; children: ReactNode }) {
  return (
    <span className={`inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-md border px-2 py-0.5 ${mono ? 'font-mono' : 'font-semibold'} ${tones[tone]} ${className}`}>
      {children}
    </span>
  );
}

/** Ícone do topo do cartão. `photoUrl` ocupa o lugar dele. */
export function CardIcon({ icon: Icon, photoUrl, muted }: { icon: LucideIcon; photoUrl?: string | null; muted?: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
        muted
          ? 'bg-muted border-border/50 text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary group-hover:border-primary/20 transition-colors'
          : 'bg-primary/10 border-primary/20 text-primary group-hover:scale-105 transition-transform'
      }`}
    >
      {photoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- endereço assinado e temporário
        <img src={photoUrl} alt="" className="h-full w-full rounded-xl object-cover" />
      ) : (
        <Icon className="size-4" />
      )}
    </span>
  );
}

export function CardTitle({ children }: { children: ReactNode }) {
  return <span className="line-clamp-2 text-xs font-semibold leading-snug text-foreground transition-colors group-hover:text-primary sm:text-sm">{children}</span>;
}

/** Segundo nome (apelido, fantasia, razão social); some quando repete o principal. */
export function OtherName({ name, other, label }: { name: string; other?: string | null; label?: string }) {
  if (!other || other.trim().toLowerCase() === name.trim().toLowerCase()) return null;
  return (
    <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
      {label ? `${label}: ` : null}
      <span className="font-medium text-foreground/80">{other}</span>
    </span>
  );
}

export function CardLine({ icon: Icon, mono, children }: { icon: LucideIcon; mono?: boolean; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon aria-hidden className="size-3 shrink-0 text-muted-foreground/70" />
      <span className={`truncate ${mono ? 'font-mono' : ''}`}>{children}</span>
    </span>
  );
}

/** Contatos e detalhes, separados do nome por uma linha. */
export function CardDetails({ children }: { children: ReactNode }) {
  return <span className="block space-y-1 border-t border-border/40 pt-1 text-[11px] text-muted-foreground">{children}</span>;
}

/** Nome na visualização em tabela. */
export function NameCell({ icon: Icon, photoUrl, name, children }: { icon: LucideIcon; photoUrl?: string | null; name: string; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <div aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground">
        {photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- endereço assinado e temporário
          <img src={photoUrl} alt="" className="h-full w-full rounded-lg object-cover" />
        ) : (
          <Icon className="size-3.5" />
        )}
      </div>
      <div className="flex min-w-0 flex-col space-y-0.5">
        <span className="max-w-[45vw] truncate font-semibold text-foreground sm:max-w-md">{name}</span>
        {children}
      </div>
    </div>
  );
}
