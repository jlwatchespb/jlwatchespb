'use client';

import { useState } from 'react';
import { unlinked, type LinkedParty, type Party } from '@/lib/domain/finance-party';
import { maskDocument } from '@/lib/domain/suppliers';
import { TextField } from '@/components/ui/form';
import { masked } from '@/components/app/contact-fields';
import { CustomerSelect } from '@/components/app/selects/customer-select';
import { SupplierSelect } from '@/components/app/selects/supplier-select';
import { UserSelect } from '@/components/app/selects/user-select';
import { flatButton } from './transaction-layout';

const records = [
  ['customer', 'cliente'],
  ['supplier', 'fornecedor'],
  ['user', 'usuário'],
] as const;

/**
 * Quem pagou ou recebeu, como no ERP Oficina: com cliente, fornecedor ou usuário vinculado, nome e documento vêm do
 * cadastro e ficam travados; sem vínculo, são digitados aqui.
 */
export function Counterparty({
  party,
  onChange,
  readOnly,
  recorded,
}: {
  party: Party | null;
  onChange: (party: Party | null) => void;
  readOnly: boolean;
  /** Nome gravado no pedido, sem cadastro. */
  recorded?: string | null;
}) {
  const [selecting, setSelecting] = useState<LinkedParty['kind'] | null>(null);
  const linked = party && party.kind !== 'loose' ? party : null;
  const typed = { name: party?.name ?? '', document: party?.document ?? '' };
  const close = () => setSelecting(null);
  const type = (patch: Partial<typeof typed>) => {
    const next = { ...typed, ...patch };
    onChange(next.name || next.document ? { kind: 'loose', ...next } : null);
  };
  return (
    <div className="space-y-4">
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border pb-4">
          {records.map(([kind, label]) => (
            <button
              type="button"
              key={kind}
              className={flatButton}
              aria-haspopup="dialog"
              onClick={() => setSelecting(kind)}
            >
              {linked?.kind === kind ? 'Trocar' : 'Selecionar'} {label}
            </button>
          ))}
          {linked && (
            <button
              type="button"
              className={flatButton + ' border-transparent bg-transparent'}
              onClick={() => onChange(unlinked(linked))}
            >
              Desvincular
            </button>
          )}
        </div>
      )}
      {linked && (
        <div className="border border-border bg-muted/20 px-3 py-2">
          <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
            {records.find(([kind]) => kind === linked.kind)?.[1]} vinculado
          </p>
          <p className="mt-0.5 text-sm font-medium wrap-anywhere">{linked.name}</p>
        </div>
      )}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          label="Nome do pagador/recebedor"
          placeholder="Nome do pagador/recebedor"
          maxLength={120}
          autoComplete="off"
          disabled={!!linked}
          className="disabled:cursor-not-allowed disabled:opacity-60"
          value={typed.name}
          onChange={(e) => type({ name: e.target.value })}
        />
        <TextField
          label="CPF/CNPJ do pagador/recebedor"
          placeholder="CPF/CNPJ"
          maxLength={18}
          autoComplete="off"
          autoCapitalize="characters"
          disabled={!!linked}
          className="disabled:cursor-not-allowed disabled:opacity-60"
          value={typed.document}
          onChange={(e) => type({ document: masked(maskDocument)(e) })}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        {linked
          ? 'Nome e documento vêm do cadastro vinculado.' + (readOnly ? '' : ' Desvincule para digitá-los à mão.')
          : !party && recorded
            ? 'Sem cadastro vinculado. Nome informado no pedido: ' + recorded + '.'
            : 'Sem cadastro vinculado: valem o nome e o documento digitados aqui.'}
      </p>
      {selecting === 'customer' && (
        <CustomerSelect
          activeOnly
          selected={
            linked?.kind === 'customer' ? { ...linked, document: linked.document ?? null, phone: null, owes: 0 } : null
          }
          onSelect={(c) => onChange({ kind: 'customer', id: c.id, name: c.name, document: c.document })}
          onClose={close}
        />
      )}
      {selecting === 'user' && (
        <UserSelect
          selected={linked?.kind === 'user' ? { ...linked, email: null } : null}
          onSelect={(u) => onChange({ kind: 'user', id: u.id, name: u.name })}
          onClose={close}
        />
      )}
      {selecting === 'supplier' && (
        <SupplierSelect
          selected={linked?.kind === 'supplier' ? { ...linked, document: linked.document ?? null } : null}
          onSelect={(s) => onChange({ kind: 'supplier', id: s.id, name: s.name, document: s.document })}
          onClose={close}
        />
      )}
    </div>
  );
}
