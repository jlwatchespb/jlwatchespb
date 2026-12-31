'use client';
// Janela flutuante da própria interface (listas e calendário). Usa a Popover API: abre por cima do diálogo,
// sem ser cortada pela rolagem dele.
import { useEffect, useEffectEvent, useLayoutEffect, useRef, type FocusEvent, type ReactNode, type RefObject } from 'react';

const GAP = 6;
const EDGE = 8;

/** O foco foi para outro campo (o clique em área vazia já fecha pela própria janela). */
export const leftBy = (e: FocusEvent) => !!e.relatedTarget && !e.currentTarget.contains(e.relatedTarget);

export function Popover({
  anchor,
  onClose,
  children,
  matchWidth = true,
  align = 'start',
  className = '',
}: {
  anchor: RefObject<HTMLElement | null>;
  onClose: () => void;
  children: ReactNode;
  /** Pelo menos da largura do campo (listas). */
  matchWidth?: boolean;
  align?: 'start' | 'end';
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const above = useRef(false);
  const close = useEffectEvent(onClose);

  /** `decide` escolhe de novo o lado; ao filtrar uma lista ela continua do lado em que abriu. */
  function place(decide: boolean) {
    const el = ref.current;
    const rect = anchor.current?.getBoundingClientRect();
    if (!el || !rect) return;
    const view = window.visualViewport;
    const top = view?.offsetTop ?? 0;
    const bottom = top + (view?.height ?? innerHeight);
    if (matchWidth) el.style.minWidth = `${rect.width}px`;
    el.style.maxHeight = '';
    const height = el.offsetHeight;
    const roomBelow = bottom - rect.bottom - GAP - EDGE;
    const roomAbove = rect.top - top - GAP - EDGE;
    if (decide) above.current = roomBelow < height && roomAbove > roomBelow;
    const room = Math.max(160, above.current ? roomAbove : roomBelow);
    if (height > room) el.style.maxHeight = `${room}px`;
    const wanted = above.current ? rect.top - GAP - el.offsetHeight : rect.bottom + GAP;
    el.style.top = `${Math.max(top + EDGE, Math.min(wanted, bottom - EDGE - el.offsetHeight))}px`;
    const left = align === 'end' ? rect.right - el.offsetWidth : rect.left;
    el.style.left = `${Math.max(EDGE, Math.min(left, document.documentElement.clientWidth - EDGE - el.offsetWidth))}px`;
  }
  const update = useEffectEvent(place);

  useLayoutEffect(() => {
    const el = ref.current!;
    el.showPopover?.();
    update(true);
    el.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
  }, []);
  // O conteúdo pode mudar de altura a cada busca
  useLayoutEffect(() => update(false));

  useEffect(() => {
    const el = ref.current!;
    const dialog = el.closest('dialog');
    const outside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (el.contains(target) || anchor.current?.contains(target)) return;
      // Tocar no fundo com uma lista aberta fecha a lista; a ficha (e o que foi digitado) fica
      if (target === dialog) e.stopPropagation();
      close();
    };
    const scroll = (e: Event) => {
      if (!el.contains(e.target as Node)) update(false);
    };
    const resize = () => update(true);
    // Esc e o botão voltar do Android fecham só a janela flutuante, não a ficha inteira
    const cancel = (e: Event) => {
      if (e.target !== dialog) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    window.visualViewport?.addEventListener('resize', resize);
    dialog?.addEventListener('cancel', cancel, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
      window.visualViewport?.removeEventListener('resize', resize);
      dialog?.removeEventListener('cancel', cancel, true);
    };
  }, [anchor]);

  return (
    <div
      ref={ref}
      popover="manual"
      className={`fixed inset-auto z-[60] m-0 max-w-[calc(100vw-1rem)] overflow-hidden rounded-xl border border-white/15 bg-[#1c1c1c] p-1.5 text-white shadow-2xl shadow-black/60 ${className}`}
    >
      {children}
    </div>
  );
}
