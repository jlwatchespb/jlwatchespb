'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Home,
  Landmark,
  ListChecks,
  Menu,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plane,
  Receipt,
  Settings,
  UserRound,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { DialogProvider } from '@/components/ui/responsive-dialog';

type Destination = { href: string; label: string; icon: LucideIcon };
const groups: { label: string; links: Destination[] }[] = [
  {
    label: 'Visão geral',
    links: [
      { href: '/app', label: 'Início', icon: Home },
      { href: '/app/pendencias', label: 'Pendências', icon: ListChecks },
    ],
  },
  {
    label: 'Operação',
    links: [
      { href: '/app/clientes', label: 'Clientes', icon: Users },
      { href: '/app/estoque', label: 'Estoque', icon: Package },
      { href: '/app/compras', label: 'Compras', icon: Plane },
      { href: '/app/negocios', label: 'Negócios', icon: Receipt },
      { href: '/app/emprestimos', label: 'Empréstimos', icon: Landmark },
    ],
  },
  {
    label: 'Administração',
    links: [
      { href: '/app/configuracoes', label: 'Configurações', icon: Settings },
      { href: '/app/conta', label: 'Conta', icon: UserRound },
    ],
  },
];
const bottom = [groups[0].links[0], groups[1].links[0], groups[1].links[1], groups[2].links[1]];

function isActive(path: string, href: string) {
  if (href === '/app/configuracoes' && path === '/app/usuarios') return true;
  return path === href || (href !== '/app' && path.startsWith(href + '/'));
}

const preference = 'jl-nav-expanded';
function subscribe(update: () => void) {
  const wide = matchMedia('(min-width:1280px)');
  wide.addEventListener('change', update);
  window.addEventListener('storage', update);
  return () => {
    wide.removeEventListener('change', update);
    window.removeEventListener('storage', update);
  };
}
function preferredWidth() {
  try {
    const value = localStorage.getItem(preference);
    if (value !== null) return value === '1';
  } catch {}
  return matchMedia('(min-width:1280px)').matches;
}

function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link href="/app" aria-label="JL Watches — Início" className="flex min-h-11 items-center gap-3 px-1 font-semibold tracking-tight text-white">
      <Image src="/brand/jl-mark-white.png" alt="" width={35} height={32} className="h-8 w-auto" priority />
      {!compact && <span className="text-lg">JL Watches</span>}
    </Link>
  );
}

export function AppShell({ children, loadAction }: { children: ReactNode; loadAction: (path: string) => Promise<ReactNode> }) {
  return (
    <DialogProvider loadAction={loadAction}>
      <ShellFrame>{children}</ShellFrame>
    </DialogProvider>
  );
}

function ShellFrame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [offline, setOffline] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);
  const preferred = useSyncExternalStore(subscribe, preferredWidth, () => false);
  const [override, setOverride] = useState<boolean>();
  const expanded = override ?? preferred;

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    const desktop = matchMedia('(min-width:1024px)');
    const resize = () => {
      if (desktop.matches) menu.current?.close();
    };
    desktop.addEventListener('change', resize);
    window.addEventListener('online', sync);
    window.addEventListener('offline', sync);
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    return () => {
      desktop.removeEventListener('change', resize);
      window.removeEventListener('online', sync);
      window.removeEventListener('offline', sync);
    };
  }, []);

  const toggle = (
    <button
      type="button"
      aria-label={expanded ? 'Recolher menu' : 'Expandir menu'}
      aria-expanded={expanded}
      aria-controls="desktop-nav"
      onClick={() => {
        setOverride(!expanded);
        try {
          localStorage.setItem(preference, expanded ? '0' : '1');
        } catch {}
      }}
      className="grid size-11 shrink-0 place-items-center rounded-xl text-slate-400 hover:bg-white/10"
    >
      {expanded ? <PanelLeftClose size={20} /> : <PanelLeftOpen size={20} />}
    </button>
  );

  function navigation(compact: boolean, mobile = false) {
    return (
      <nav aria-label="Principal" id={mobile ? 'mobile-nav' : 'desktop-nav'} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto py-2">
        {groups.map(({ label, links }, index) => (
          <div key={label} className={index === 2 ? 'mt-auto space-y-1 border-t border-white/10 pt-3' : 'space-y-1'}>
            {!compact && index !== 2 && <p className="px-3 py-2 text-xs font-semibold uppercase tracking-widest text-slate-500">{label}</p>}
            {links.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                aria-label={label}
                title={compact ? label : undefined}
                aria-current={isActive(pathname, href) ? 'page' : undefined}
                className="nav-destination flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-slate-400 hover:bg-white/5 hover:text-white aria-[current=page]:bg-white/10 aria-[current=page]:text-white"
              >
                <Icon size={20} aria-hidden />
                {compact ? <span className="nav-tip">{label}</span> : label}
              </Link>
            ))}
          </div>
        ))}
      </nav>
    );
  }

  return (
    <div className={`min-h-dvh print:pl-0 ${expanded ? 'lg:pl-[248px]' : 'lg:pl-[72px]'}`}>
      <a
        href="#conteudo"
        className="skip-link sr-only focus:not-sr-only focus:fixed focus:left-3 focus:z-[60] focus:rounded-xl focus:bg-white focus:px-4 focus:py-2 focus:text-black"
      >
        Pular para o conteúdo
      </a>
      <aside
        className={`fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-white/10 bg-[#101010] px-[13px] py-4 lg:flex print:hidden ${expanded ? 'w-[248px]' : 'w-[72px]'}`}
      >
        <div className="mb-2 flex items-center justify-between">
          <Brand compact={!expanded} />
          {expanded && toggle}
        </div>
        {!expanded && toggle}
        {navigation(!expanded)}
      </aside>
      <header className="safe-top safe-x sticky top-0 z-40 flex items-center justify-between border-b border-white/5 bg-[#0a0a0a]/95 py-1.5 backdrop-blur lg:hidden">
        <Brand />
        <button
          className="flex min-h-11 items-center gap-2 px-2 text-sm"
          aria-expanded={drawer}
          aria-controls="mobile-nav"
          onClick={() => {
            menu.current?.showModal();
            setDrawer(true);
          }}
        >
          <Menu size={21} /> Menu
        </button>
      </header>
      <dialog
        ref={menu}
        aria-label="Menu"
        className="safe-top safe-bottom m-0 h-dvh max-h-none w-72 bg-surface px-4 text-white backdrop:bg-black/70 open:flex open:flex-col"
        onClose={() => setDrawer(false)}
        onClick={(e) => {
          if ((e.target as Element).closest('a') || e.clientX > e.currentTarget.getBoundingClientRect().right) e.currentTarget.close();
        }}
      >
        <div className="flex items-center justify-between py-2">
          <Brand />
          <button className="grid size-11 place-items-center" aria-label="Fechar menu" onClick={() => menu.current?.close()}>
            <X />
          </button>
        </div>
        {drawer && navigation(false, true)}
      </dialog>
      {offline && (
        <div role="status" className="bg-amber-500/15 px-4 py-3 text-center text-amber-100">
          Você está sem conexão. Algumas ações precisam de internet para serem registradas. Confira a confirmação antes de sair da tela.
        </div>
      )}
      <main id="conteudo" tabIndex={-1} className="pb-safe-nav safe-x min-w-0 pt-5 lg:pt-8">
        {children}
      </main>
      <nav
        aria-label="Navegação inferior"
        className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-[#0a0a0a]/95 backdrop-blur lg:hidden"
      >
        <div className="safe-x mx-auto grid h-[var(--mobile-nav-height)] max-w-lg grid-cols-4 items-center">
          {bottom.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              aria-current={isActive(pathname, link.href) ? 'page' : undefined}
              className="flex h-full flex-col items-center justify-center gap-1 text-xs font-medium text-slate-400 aria-[current=page]:text-white"
            >
              <link.icon aria-hidden />
              {link.label}
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}
