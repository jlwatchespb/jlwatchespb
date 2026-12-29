'use client';

import { createContext, Fragment, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, X } from 'lucide-react';
import { toast } from 'sonner';
import { isSheet } from './sheet-path';
import { Modal } from './modal';
import { Button, Spinner } from './button';
import { Toaster, toastHost } from './sonner';

type LoadAction = (path: string) => Promise<ReactNode>;

function focusList() {
  const fallback = document.querySelector<HTMLElement>('main input[type=search], main [data-list]') ?? document.getElementById('conteudo');
  fallback?.focus({ preventScroll: true });
}

interface Controls {
  close: () => void;
  /** Sem `next`, fecha. Com a própria ficha em `next`, recarrega com o que foi salvo; com outra, abre a outra. */
  onSaved: (message: string, next?: string) => void;
  navigate: (href: string, replace?: boolean) => void;
  refresh: () => void;
  header: HTMLElement | null;
  footer: HTMLElement | null;
}
const Context = createContext<Controls | null>(null);

export function useDialog() {
  const controls = useContext(Context);
  if (!controls) throw new Error('Ficha fora do aplicativo');
  return controls;
}

export function DialogHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  const { header } = useDialog();
  return (
    header &&
    createPortal(
      <>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-semibold">{title}</h1>
          {subtitle && <div className="mt-1 text-sm text-slate-400">{subtitle}</div>}
        </div>
        {action}
      </>,
      header
    )
  );
}

export function DialogFooter({ children, cancel = true }: { children?: ReactNode; cancel?: boolean }) {
  const { close, footer } = useDialog();
  return (
    footer &&
    createPortal(
      <>
        {cancel && (
          <Button variant="ghost" className="shrink-0" onClick={close}>
            {children ? 'Cancelar' : 'Fechar'}
          </Button>
        )}
        {children}
      </>,
      footer
    )
  );
}

/** Ficha por cima da ficha: serve para um cadastro no meio de outro, sem perder o que está atrás. */
export function SheetModal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  // Espera um salvamento que já começou, como a ficha
  const close = () => {
    if (!root.current?.querySelector('[aria-busy=true]')) onClose();
  };
  const controls: Controls = { close, onSaved: close, navigate: () => {}, refresh: () => {}, header: null, footer };
  return (
    <Modal title={title} full onClose={close}>
      <div ref={root} className="flex min-h-0 flex-1 flex-col">
        <div className="sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <Context.Provider value={controls}>{children}</Context.Provider>
        </div>
        <footer ref={setFooter} className="sheet-footer flex shrink-0 items-center justify-end gap-2 border-t border-white/10 px-4 py-3 sm:px-6">
          <Button variant="secondary" onClick={close}>
            Fechar
          </Button>
        </footer>
      </div>
    </Modal>
  );
}

function isTouch(e: MouseEvent) {
  const type = (e.nativeEvent as PointerEvent).pointerType;
  return type ? type === 'touch' : matchMedia('(pointer: coarse)').matches;
}

function changeSheet(href: string, replace = false) {
  const url = new URL(location.href);
  const current = url.searchParams.get('ficha');
  url.searchParams.set('ficha', href);
  // O marcador só existe para entradas criadas aqui, com uma origem conhecida.
  if (replace) history.replaceState({ jlSheet: history.state?.jlSheet }, '', url);
  else history.pushState({ jlSheet: { parent: current } }, '', url);
}

export function DialogProvider({ children, loadAction }: { children: ReactNode; loadAction: LoadAction }) {
  const route = useSearchParams().get('ficha');
  const router = useRouter();
  const [origin, setOrigin] = useState<HTMLElement | null>(null);
  const refreshOnClose = useRef(false);

  useEffect(() => {
    if (route) return;
    if (refreshOnClose.current) {
      refreshOnClose.current = false;
      router.refresh();
    }
  }, [route, router]);

  // O registro pode desaparecer do filtro só quando a lista atualizada chega do servidor.
  useEffect(() => {
    if (!route && origin && !origin.isConnected && document.activeElement === document.body) focusList();
  }, [children, route, origin]);

  function intercept(e: MouseEvent) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const link = (e.target as Element).closest('a');
    if (!link || link.target || link.origin !== location.origin || !isSheet(link.pathname)) return;
    e.preventDefault();
    // Nas listas, o mouse só abre com dois cliques. Toque e teclado (detail 0) abrem de primeira.
    if (link.matches('.record-link') && e.detail === 1 && !isTouch(e)) return;
    setOrigin(link);
    changeSheet(link.pathname + link.search + link.hash);
  }

  return (
    <>
      <div onClickCapture={intercept}>{children}</div>
      {route && (
        <ResponsiveDialog
          loadAction={loadAction}
          key={route}
          route={route}
          origin={origin}
          // A lista está coberta pela ficha: atualiza ao fechar. Antes disso, a troca de endereço da ficha
          // no meio da atualização faria o Next recarregar a página inteira.
          onChanged={() => {
            refreshOnClose.current = true;
          }}
        />
      )}
      {/* Sempre no mesmo canto da tela, com ou sem ficha aberta; no celular, acima da barra de navegação */}
      <Toaster offset="1.5rem" mobileOffset={{ bottom: 'calc(6.5rem + var(--safe-bottom))' }} />
    </>
  );
}

function ResponsiveDialog({
  loadAction,
  route,
  origin,
  onChanged,
}: {
  loadAction: LoadAction;
  route: string;
  origin: HTMLElement | null;
  onChanged: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const accepted = useRef(false);
  const [header, setHeader] = useState<HTMLElement | null>(null);
  const [footer, setFooter] = useState<HTMLElement | null>(null);
  const [content, setContent] = useState<ReactNode>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const reloading = useRef(false);
  const [version, setVersion] = useState(0);
  const [parent, setParent] = useState(false);
  const small = /^\/app\/(conta|usuarios|configuracoes\/(tipos|status))/.test(route);

  // Fechar descarta o que não foi salvo, sem perguntar. Só espera um salvamento que já começou.
  const canLeave = useCallback(() => accepted.current || !dialog.current?.querySelector('[aria-busy=true]'), []);

  useLayoutEffect(() => {
    const el = dialog.current!;
    const url = new URL(location.href);
    // Um link direto recebe sua própria entrada de retorno interna.
    if (!history.state?.jlSheet) {
      const base = new URL(url);
      base.searchParams.delete('ficha');
      history.replaceState(null, '', base);
      history.pushState({ jlSheet: { parent: null, direct: true } }, '', url);
    }
    queueMicrotask(() => setParent(!!history.state?.jlSheet?.parent));
    el.showModal();
    el.append(toastHost());
    const viewport = window.visualViewport;
    function resize() {
      el.style.setProperty('--height', (viewport?.height ?? innerHeight) + 'px');
      el.style.setProperty('--offset', (viewport?.offsetTop ?? 0) + 'px');
    }
    resize();
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    function back(event: PopStateEvent) {
      if (location.href === url.href || canLeave()) return;
      event.stopImmediatePropagation();
      history.forward();
    }
    window.addEventListener('popstate', back, true);
    return () => {
      window.removeEventListener('popstate', back, true);
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      document.body.append(toastHost());
      el.close();
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return;
        if (origin?.isConnected) origin.focus({ preventScroll: true });
        else focusList();
      });
    };
  }, [canLeave, origin]);

  useEffect(() => {
    let live = true;
    loadAction(route)
      .then((node) => {
        if (!live) return;
        setContent(node);
        setError(false);
        // Depois de salvar, os campos começam de novo a partir do que ficou gravado
        if (reloading.current) {
          reloading.current = false;
          accepted.current = false;
          setVersion((v) => v + 1);
        }
      })
      .catch(() => {
        if (live) setError(true);
      });
    return () => {
      live = false;
    };
  }, [route, revision, loadAction]);

  function close() {
    if (!canLeave()) return;
    accepted.current = true;
    if (history.state?.jlSheet && !history.state.jlSheet.direct) history.back();
    else {
      const url = new URL(location.href);
      url.searchParams.delete('ficha');
      history.replaceState(null, '', url);
    }
  }
  function navigate(href: string, replace = false) {
    if (!canLeave()) return;
    if (isSheet(href.split(/[?#]/)[0])) changeSheet(href, replace);
    else router.push(href);
  }
  const controls: Controls = {
    header,
    footer,
    close,
    navigate,
    refresh() {
      onChanged();
      setRevision((v) => v + 1);
    },
    onSaved(message, next) {
      accepted.current = true;
      toast.success(message);
      onChanged();
      // Editar aberto a partir da própria ficha: voltar a ela já mostra o que foi salvo
      if (next && next === history.state?.jlSheet?.parent) close();
      else if (next && next !== route) {
        navigate(next, true);
      } else if (next) {
        reloading.current = true;
        controls.refresh();
      } else close();
    },
  };
  function follow(e: MouseEvent) {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const link = (e.target as Element).closest('a');
    if (!link || link.target || link.origin !== location.origin || link.download) return;
    e.preventDefault();
    navigate(link.pathname + link.search + link.hash);
  }

  return (
    <Context.Provider value={controls}>
      <dialog
        ref={dialog}
        aria-labelledby="sheet-heading"
        aria-modal="true"
        className={`jl-dialog ${small ? 'sheet-small' : ''}`}
        onCancel={(e) => {
          e.preventDefault();
          close();
        }}
        onPointerDown={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        onClickCapture={follow}
        onKeyDown={(e) => {
          if (e.key !== 'Tab') return;
          const nodes = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,[tabindex="0"]')).filter(
            (el) => !el.matches(':disabled') && el.tabIndex >= 0 && el.getClientRects().length
          );
          const from = e.shiftKey ? nodes[0] : nodes.at(-1);
          if (document.activeElement === from) {
            e.preventDefault();
            (e.shiftKey ? nodes.at(-1) : nodes[0])?.focus();
          }
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <header className="flex shrink-0 items-center gap-1 border-b border-white/10 px-4 py-3 sm:px-6">
            {parent && (
              <button className="grid size-11 place-items-center" aria-label="Voltar à ficha anterior" onClick={close}>
                <ArrowLeft className="size-6" />
              </button>
            )}
            <div id="sheet-heading" className="flex min-w-0 flex-1 items-center" ref={setHeader}>
              {content === undefined && <span>{error ? 'Erro ao abrir' : 'Carregando…'}</span>}
              {content === null && <span>Registro não encontrado</span>}
            </div>
            <button className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-white/10" aria-label="Fechar ficha" onClick={close}>
              <X className="size-6" />
            </button>
          </header>
          <div className="sheet-body min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
            {error && (
              <div role="alert">
                Não foi possível carregar os dados.{' '}
                <Button
                  onClick={() => {
                    setError(false);
                    setRevision((v) => v + 1);
                  }}
                >
                  Tentar novamente
                </Button>
              </div>
            )}
            {content === undefined
              ? !error && (
                  <div className="grid h-full place-content-center text-slate-400" role="status">
                    <span><Spinner /> Carregando…</span>
                  </div>
                )
              : <Fragment key={version}>{content ?? <p>Este registro não está disponível.</p>}</Fragment>}
          </div>
          <footer ref={setFooter} className="sheet-footer flex shrink-0 items-center justify-end gap-2 border-t border-white/10 px-4 py-3 sm:px-6">
            <Button variant="secondary" onClick={close}>
              Fechar
            </Button>
          </footer>
        </div>
      </dialog>
    </Context.Provider>
  );
}
