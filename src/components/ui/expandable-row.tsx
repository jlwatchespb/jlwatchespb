'use client';
// Linha de lista que abre os detalhes ali mesmo; tocar no resto da linha continua abrindo a ficha.
import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { Cell } from './records';

export function ExpandableRow({ label, title, toggleLabel, details, columns, children }: {
  /** Primeira coluna: nome e conteúdo. */
  label: string;
  title: ReactNode;
  /** O que o botão mostra, para leitores de tela: "Mercadorias do pedido 3". */
  toggleLabel: string;
  details: ReactNode;
  /** Total de colunas da lista. */
  columns: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  // Ao fechar, os detalhes só saem da página quando a animação termina
  const [mounted, setMounted] = useState(false);
  const id = useId();
  return (
    <>
      <tr>
        <Cell label={label}>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label={toggleLabel}
              aria-expanded={open}
              aria-controls={open ? id : undefined}
              onClick={() => {
                setOpen(!open);
                setMounted(true);
              }}
              className="relative z-1 -ml-2 grid size-11 shrink-0 place-items-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <ChevronRight className={`size-5 transition-transform duration-250 ease-out motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden />
            </button>
            <div className="min-w-0">{title}</div>
          </div>
        </Cell>
        {children}
      </tr>
      {mounted ? (
        <tr id={id} className="record-details">
          <td colSpan={columns}>
            <div
              className="record-reveal"
              data-open={open}
              inert={!open}
              onTransitionEnd={(e) => {
                if (e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && !open) setMounted(false);
              }}
            >
              <div>{details}</div>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
