'use client';

import { useId, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from 'react';
import { Ellipsis, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { deleteRecordAction, type RecordKind } from '@/app/actions/delete-record';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/layout';
import { Modal } from '@/components/ui/modal';
import { Popover, leftBy } from '@/components/ui/popover';

const messages: Record<RecordKind, string> = {
  customers: 'O cadastro será excluído definitivamente. Clientes com histórico financeiro ficam protegidos.',
  items: 'A mercadoria e os custos cadastrados nela serão excluídos definitivamente.',
  purchases: 'O pedido e suas linhas serão excluídos definitivamente. As mercadorias já cadastradas serão mantidas.',
  deals: 'O registro sairá da lista de toda a loja. O histórico, o estoque e os valores financeiros serão mantidos.',
  loan_contracts: 'O empréstimo sairá da lista de toda a loja. O contrato e os pagamentos serão mantidos.',
  profiles: 'O acesso à loja será encerrado e o usuário sairá da lista. A conta e a autoria dos registros serão preservadas.',
  suppliers: 'O cadastro do fornecedor será excluído definitivamente.',
  item_types: 'O tipo de mercadoria e as definições dos seus campos e custos serão excluídos definitivamente.',
  purchase_statuses: 'O status será excluído definitivamente das opções de pedido.',
};

type Props = {
  kind: RecordKind;
  recordId: string;
  name: string;
  links: { label: string; href: string; disabled?: boolean }[];
  /** Operações próprias do registro, depois dos links. */
  actions?: { label: string; icon?: ReactNode; onSelect: () => void }[];
  blocked?: string;
};

const option = 'flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm font-medium hover:bg-white/10 focus-visible:bg-white/10';

export function RecordActions({ kind, recordId, name, links, actions = [], blocked }: Props) {
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const description = useId();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [pending, startTransition] = useTransition();
  const label = `Ações de ${name}`;
  const fromList = kind === 'deals' || kind === 'loan_contracts';

  function dismiss() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Tab') {
      dismiss();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      dismiss();
      return;
    }
    const options = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role=menuitem]'));
    const index = options.indexOf(document.activeElement as HTMLElement);
    let next: number;
    switch (e.key) {
      case 'Home': next = 0; break;
      case 'End': next = options.length - 1; break;
      case 'ArrowUp': next = (index + options.length - 1) % options.length; break;
      case 'ArrowDown': next = (index + 1) % options.length; break;
      default: return;
    }
    e.preventDefault();
    options[next].focus();
  }

  function remove() {
    setError('');
    startTransition(async () => {
      try {
        const result = await deleteRecordAction(kind, recordId);
        if (!result.ok) return setError(result.error);
        setConfirm(false);
        toast.success(fromList ? 'Registro excluído da lista.' : kind === 'profiles' ? 'Acesso removido.' : 'Registro excluído.');
      } catch {
        setError('Não foi possível confirmar a exclusão. Atualize a lista antes de tentar de novo.');
      }
    });
  }

  return (
    <>
      <button
        type="button"
        ref={trigger}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className="relative z-1 inline-grid size-11 shrink-0 place-items-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white aria-expanded:bg-white/10"
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <Ellipsis className="size-6" aria-hidden />
      </button>
      {open && (
        <Popover anchor={trigger} onClose={() => setOpen(false)} matchWidth={false} align="end" className="w-56 overflow-y-auto!">
          <div
            role="menu"
            id={menuId}
            aria-label={label}
            onKeyDown={navigate}
            onBlur={(e) => {
              if (leftBy(e) && e.relatedTarget !== trigger.current) setOpen(false);
            }}
          >
            {links.map(({ href, label, disabled }, index) => (
              <a key={href} role="menuitem" tabIndex={-1} data-autofocus={index === 0 || undefined}
                className={`${option} aria-disabled:cursor-not-allowed aria-disabled:opacity-50`}
                aria-disabled={disabled || undefined} href={disabled ? undefined : href} onClick={disabled ? undefined : dismiss}>
                {label}
              </a>
            ))}
            {actions.map(({ label, icon, onSelect }) => (
              <button key={label} type="button" role="menuitem" tabIndex={-1} className={option}
                onClick={() => {
                  dismiss();
                  onSelect();
                }}>
                {icon}{label}
              </button>
            ))}
            <div className="my-1 border-t border-white/10" />
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={`${option} text-rose-300 hover:bg-rose-500/10`}
              onClick={() => {
                dismiss();
                setError('');
                setConfirm(true);
              }}
            >
              <Trash2 className="size-4" aria-hidden /> Excluir
            </button>
          </div>
        </Popover>
      )}
      {confirm && (
        <Modal title={fromList ? 'Excluir da lista?' : kind === 'profiles' ? 'Excluir acesso?' : 'Excluir registro?'} alertDescriptionId={description} busy={pending} onClose={() => setConfirm(false)}>
          <div id={description} className="space-y-2">
            <p className="font-semibold wrap-anywhere">{name}</p>
            <p className="text-slate-300">{blocked || messages[kind]}</p>
          </div>
          {error && <div className="mt-4"><Alert>{error}</Alert></div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="ghost" disabled={pending} onClick={() => setConfirm(false)}>{blocked ? 'Fechar' : 'Cancelar'}</Button>
            {!blocked && <Button variant="danger" loading={pending} onClick={remove}>{pending ? 'Excluindo…' : 'Excluir'}</Button>}
          </div>
        </Modal>
      )}
    </>
  );
}
