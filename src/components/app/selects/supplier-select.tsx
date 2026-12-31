'use client';
import { Building2, Mail, MapPin, Phone, Truck } from 'lucide-react';
import { selectSuppliersAction } from '@/app/actions/selects';
import type { SupplierOption } from '@/lib/domain/suppliers';
import { formatPhone } from '@/lib/format';
import { SheetModal } from '@/components/ui/responsive-dialog';
import { SupplierEditor } from '@/components/app/suppliers-panel';
import { CardDetails, CardLine, CardTitle, NameCell, OtherName, Pill } from './parts';
import { RecordSelect } from './record-select';

export function SupplierSelect({ selected, onSelect, onClose }: { selected?: SupplierOption | null; onSelect: (supplier: SupplierOption) => void; onClose: () => void }) {
  return (
    <RecordSelect
      title="Selecionar Fornecedor"
      description="Busque por razão social, nome fantasia, CNPJ/CPF, e-mail ou cidade."
      icon={Truck}
      cardIcon={() => Building2}
      noun="fornecedores"
      placeholder="Buscar por razão social, nome fantasia, #ID ou CNPJ/CPF..."
      hint={{ code: '00.000.000/0001-00', text: 'Busca CNPJ' }}
      source={selectSuppliersAction}
      selected={selected}
      terms={(s) => [s.name, s.legalName, s.document, s.document?.replace(/[^A-Z0-9]/gi, ''), s.phone, formatPhone(s.phone), s.email, s.city]}
      badge={(s) => (s.document ? <Pill mono tone="sky">{s.document}</Pill> : null)}
      card={(s) => (
        <>
          <span className="block">
            <CardTitle>{s.name}</CardTitle>
            <OtherName name={s.name} other={s.legalName} label="Razão social" />
          </span>
          <CardDetails>
            {s.phone ? <CardLine icon={Phone}>{formatPhone(s.phone)}</CardLine> : null}
            {s.email ? <CardLine icon={Mail}>{s.email}</CardLine> : null}
            {s.city ? <CardLine icon={MapPin}>{s.city}</CardLine> : null}
          </CardDetails>
        </>
      )}
      columns={[
        {
          head: 'Nome',
          cell: (s) => (
            <NameCell icon={Building2} name={s.name}>
              <span className="font-mono text-[11px] text-muted-foreground sm:hidden">{s.document}</span>
            </NameCell>
          ),
        },
        { head: 'Razão Social', className: 'hidden sm:table-cell', cell: (s) => <span className="text-muted-foreground">{s.legalName || '—'}</span> },
        { head: 'CNPJ / CPF', className: 'hidden md:table-cell', cell: (s) => <span className="font-mono text-muted-foreground">{s.document || '—'}</span> },
        { head: 'Contato', className: 'hidden lg:table-cell', cell: (s) => <span className="text-muted-foreground">{formatPhone(s.phone) || s.city || '—'}</span> },
      ]}
      empty={{ title: 'Nenhum fornecedor encontrado', none: 'Nenhum fornecedor ativo cadastrado.', tryOther: 'Tente buscar por outros termos como razão social ou CNPJ.' }}
      create={{
        label: 'Novo Fornecedor',
        form: ({ cancel, choose }) => (
          <SheetModal title="Novo fornecedor" onClose={cancel}>
            <SupplierEditor onCreated={choose} />
          </SheetModal>
        ),
      }}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}
