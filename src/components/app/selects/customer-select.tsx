'use client';
import { useState } from 'react';
import { Building2, FileText, Mail, MapPin, Phone, User, Users } from 'lucide-react';
import { saveCustomerAction } from '@/app/actions/customers';
import { selectCustomersAction } from '@/app/actions/selects';
import type { CustomerOption } from '@/lib/domain/app-data';
import { formatBRL, formatPhone } from '@/lib/format';
import { Alert } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { CardDetails, CardLine, CardTitle, NameCell, OtherName, Pill } from './parts';
import { RecordSelect } from './record-select';

/** Inativo só aparece quando é procurado; com `activeOnly`, nem assim. */
export function CustomerSelect({
  customers,
  selected,
  allowCreate = true,
  activeOnly = false,
  empty = 'Nenhum cliente cadastrado ainda.',
  onSelect,
  onClose,
}: {
  /** Lista já carregada; sem ela, a janela busca os clientes ao abrir. */
  customers?: CustomerOption[];
  selected?: CustomerOption | null;
  allowCreate?: boolean;
  activeOnly?: boolean;
  empty?: string;
  onSelect: (customer: CustomerOption) => void;
  onClose: () => void;
}) {
  return (
    <RecordSelect
      title="Selecionar Cliente"
      description="Busque por nome, apelido, CPF/CNPJ, e-mail, telefone ou cidade."
      icon={Users}
      cardIcon={(c) => (c.personType === 'juridica' ? Building2 : User)}
      noun="clientes"
      placeholder="Buscar por nome, apelido, #ID, CPF/CNPJ ou telefone..."
      hint={{ code: '000.000.000-00', text: 'Busca por CPF' }}
      source={customers ?? selectCustomersAction}
      selected={selected}
      offered={(c, searching) => c.isActive !== false || (searching && !activeOnly)}
      terms={(c) => [c.name, c.tradeName, c.phone, formatPhone(c.phone), c.document, c.document?.replace(/[^A-Z0-9]/gi, ''), c.email, c.city, c.state]}
      filter={{
        label: 'Tipo Pessoa',
        all: 'Todos os Tipos',
        options: [{ value: 'fisica', label: 'Pessoa Física (PF)' }, { value: 'juridica', label: 'Pessoa Jurídica (PJ)' }],
        test: (c, value) => (c.personType ?? 'fisica') === value,
      }}
      badge={(c) => (c.personType === 'juridica' ? <Pill tone="sky">Pessoa Jurídica</Pill> : <Pill tone="emerald">Pessoa Física</Pill>)}
      card={(c) => (
        <>
          <span className="block">
            <CardTitle>{c.name}</CardTitle>
            <OtherName name={c.name} other={c.tradeName} />
            <span className="mt-0.5 block text-[11px] text-muted-foreground">
              <CardLine icon={FileText} mono>{c.document || '—'}</CardLine>
            </span>
          </span>
          <CardDetails>
            {c.phone ? <CardLine icon={Phone}>{formatPhone(c.phone)}</CardLine> : null}
            {c.email ? <CardLine icon={Mail}>{c.email}</CardLine> : null}
            {c.city || c.state ? <CardLine icon={MapPin}>{place(c)}</CardLine> : null}
          </CardDetails>
          {c.owes > 0 ? (
            <span className="block space-y-1 border-t border-border/40 pt-2">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Em aberto</span>
              <Pill tone="amber">Deve {formatBRL(c.owes)}</Pill>
            </span>
          ) : null}
        </>
      )}
      footer={(c) => ({ left: <Status customer={c} /> })}
      columns={[
        {
          head: 'Cliente / Nome',
          cell: (c) => (
            <NameCell icon={c.personType === 'juridica' ? Building2 : User} name={c.name}>
              <OtherName name={c.name} other={c.tradeName} />
              <span className="text-[11px] text-muted-foreground">
                <span className="font-mono sm:hidden">{c.document}</span>
                <span className="hidden sm:inline">{place(c)}</span>
              </span>
            </NameCell>
          ),
        },
        { head: 'CPF / CNPJ', className: 'hidden sm:table-cell', cell: (c) => <span className="font-mono text-muted-foreground">{c.document || '—'}</span> },
        {
          head: 'Contato',
          className: 'hidden md:table-cell',
          cell: (c) => (
            <span className="flex flex-col text-[11px] text-muted-foreground">
              <span>{formatPhone(c.phone) || '—'}</span>
              <span className="max-w-40 truncate text-muted-foreground/70">{c.email}</span>
            </span>
          ),
        },
        { head: 'Em aberto', className: 'hidden lg:table-cell', cell: (c) => (c.owes > 0 ? <Pill tone="amber">{formatBRL(c.owes)}</Pill> : <span className="text-muted-foreground/60">—</span>) },
        { head: 'Status', className: 'w-24 text-center max-sm:hidden', cell: (c) => <Status customer={c} /> },
      ]}
      empty={{ title: 'Nenhum cliente encontrado', none: empty, tryOther: 'Tente buscar por outros termos como nome, telefone ou CPF.' }}
      create={
        allowCreate
          ? {
              label: 'Novo Cliente',
              form: ({ query, records, cancel, choose }) => <QuickCustomerForm initialName={query} known={records} onCancel={cancel} onCreated={choose} />,
            }
          : undefined
      }
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}

const place = (c: CustomerOption) => [c.city, c.state].filter(Boolean).join(' - ');

function Status({ customer: c }: { customer: CustomerOption }) {
  return c.isActive === false ? <Pill tone="rose">INATIVO</Pill> : c.isProvisional ? <Pill tone="amber">AVULSO</Pill> : <Pill tone="emerald">ATIVO</Pill>;
}

function QuickCustomerForm({ initialName, known, onCreated, onCancel }: { initialName: string; known: CustomerOption[]; onCreated: (c: CustomerOption) => void; onCancel: () => void }) {
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<CustomerOption | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (allowDuplicate = false) => {
    setSaving(true);
    setError(null);
    setDuplicate(null);
    try {
      const res = await saveCustomerAction({ name, phone }, { allowDuplicate });
      if (res.ok) return onCreated({ id: res.customer.id, name: res.customer.name, phone: res.customer.phone, document: null, owes: 0 });
      setError(res.error);
      setDuplicate(known.find((c) => c.id === res.duplicate?.id) ?? null);
    } catch {
      setError('Sem conexão. Confira se o cliente já aparece na lista antes de tentar de novo.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title="Novo cliente" busy={saving} onClose={onCancel}>
      <div className="space-y-3">
        <TextField label="Nome" required value={name} onChange={(e) => setName(e.target.value)} autoFocus autoComplete="off" />
        <TextField label="Telefone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" placeholder="(83) 99999-9999" />
        {error ? (
          <Alert>
            {error}
            {duplicate ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" onClick={() => onCreated(duplicate)}>
                  Usar {duplicate.name}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => save(true)}>
                  Criar outro mesmo assim
                </Button>
              </div>
            ) : null}
          </Alert>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Button variant="ghost" onClick={onCancel} disabled={saving}>
            Cancelar
          </Button>
          <Button onClick={() => save(false)} loading={saving} disabled={!name.trim()}>
            Salvar
          </Button>
        </div>
      </div>
    </Modal>
  );
}
