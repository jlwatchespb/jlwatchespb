'use client';
// Avisos passageiros: o Sonner do shadcn/ui, sempre no tema escuro do sistema. Para avisar: toast.success('…').
import { useEffect, useSyncExternalStore, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';

let host: HTMLElement | undefined;
/**
 * Elemento onde os avisos vivem. Uma ficha aberta cobre e bloqueia tudo o que está fora dela, então ela
 * traz este elemento para dentro e o devolve ao fechar; o aviso em andamento continua na tela.
 */
export const toastHost = () => (host ??= document.createElement('div'));

const never = () => () => {};

export function Toaster(props: ToasterProps) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  useEffect(() => {
    if (!toastHost().isConnected) document.body.append(toastHost());
  }, []);
  if (!inBrowser) return null;
  return createPortal(
    <Sonner
      theme="dark"
      className="toaster group"
      containerAriaLabel="Avisos"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          '--normal-bg': 'var(--surface-2)',
          '--normal-text': 'var(--foreground)',
          '--normal-border': 'var(--border)',
          '--border-radius': '0.625rem',
          fontFamily: 'inherit', // o Sonner usaria a fonte do aparelho
          // O clique passa para o que está atrás (o Salvar da ficha), e o mouse parado ali não segura o aviso na tela
          pointerEvents: 'none',
        } as CSSProperties
      }
      {...props}
    />,
    toastHost()
  );
}
