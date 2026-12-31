'use client';
// Janela pequena por cima da ficha (adicionar custo, ver imagem). Fechar descarta o que foi digitado, como na ficha.
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

const stop = (e: SyntheticEvent) => e.stopPropagation();

export function Modal({ title, onClose, busy = false, wide = false, full = false, className = '', renderHeader, alertDescriptionId, children }: {
  title: string;
  className?: string;
  renderHeader?: (heading: ReactNode) => ReactNode;
  onClose: () => void;
  busy?: boolean;
  wide?: boolean;
  /** Do tamanho da ficha; quem usa cuida da rolagem. */
  full?: boolean;
  alertDescriptionId?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [origin] = useState(() => document.activeElement as HTMLElement | null);

  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    body.current?.querySelector<HTMLElement>('button:enabled, input:enabled, textarea:enabled')?.focus();
    return () => el.close();
  }, []);
  // O botão que abriu pode ter ficado inerte até a janela sair da tela
  useEffect(() => () => void requestAnimationFrame(() => origin?.isConnected && origin.focus({ preventScroll: true })), [origin]);

  const close = () => {
    if (!busy) onClose();
  };
  const heading = <h2 id={titleId} className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h2>;
  return createPortal(
    // Os eventos do React sobem até a ficha mesmo fora dela: não podem fechar nem salvar o que está atrás
    <dialog
      ref={ref}
      role={alertDescriptionId ? 'alertdialog' : undefined}
      aria-describedby={alertDescriptionId}
      aria-labelledby={titleId}
      className={full ? 'jl-dialog ' + className : `m-auto max-h-[90dvh] overflow-y-auto rounded-2xl border border-white/15 bg-[#161616] p-0 text-white shadow-2xl backdrop:bg-black/70 ${wide ? 'w-fit max-w-[95vw]' : 'w-[min(28rem,95vw)]'}`}
      onKeyDown={stop}
      onSubmit={stop}
      onClick={stop}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) close();
      }}
      onCancel={(e) => {
        e.stopPropagation();
        e.preventDefault();
        close();
      }}
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-white/10 py-2 pl-5 pr-2">
        {renderHeader ? renderHeader(heading) : heading}
        <button type="button" aria-label="Fechar janela" onClick={close} className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-white/10">
          <X className="size-5" aria-hidden />
        </button>
      </header>
      <div ref={body} className={full ? 'flex min-h-0 flex-1 flex-col' : 'p-5'}>{children}</div>
    </dialog>,
    document.body
  );
}
