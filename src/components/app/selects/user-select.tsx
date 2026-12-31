'use client';
import { Mail, Phone, User, Users } from 'lucide-react';
import { selectUsersAction } from '@/app/actions/selects';
import type { UserOption } from '@/lib/domain/app-data';
import { formatPhone } from '@/lib/format';
import { CardDetails, CardLine, CardTitle, NameCell, Pill } from './parts';
import { RecordSelect } from './record-select';

const active = <Pill tone="emerald">ATIVO</Pill>;

export function UserSelect({ selected, onSelect, onClose }: { selected?: UserOption | null; onSelect: (user: UserOption) => void; onClose: () => void }) {
  return (
    <RecordSelect
      title="Selecionar Usuário"
      description="Busque por nome, e-mail ou telefone."
      icon={Users}
      cardIcon={() => User}
      noun="usuários"
      placeholder="Buscar por nome, #ID, e-mail ou telefone..."
      hint={{ code: 'nome@', text: 'Busca por e-mail' }}
      source={selectUsersAction}
      selected={selected}
      terms={(u) => [u.name, u.email, u.phone, formatPhone(u.phone)]}
      card={(u) => (
        <>
          <CardTitle>{u.name}</CardTitle>
          <CardDetails>
            {u.email ? <CardLine icon={Mail}>{u.email}</CardLine> : null}
            {u.phone ? <CardLine icon={Phone}>{formatPhone(u.phone)}</CardLine> : null}
          </CardDetails>
        </>
      )}
      footer={() => ({ left: active })}
      columns={[
        {
          head: 'Usuário / Nome',
          cell: (u) => (
            <NameCell icon={User} name={u.name}>
              <span className="text-[11px] text-muted-foreground sm:hidden">{u.email}</span>
            </NameCell>
          ),
        },
        { head: 'E-mail', className: 'hidden sm:table-cell', cell: (u) => <span className="text-muted-foreground">{u.email || '—'}</span> },
        { head: 'Telefone', className: 'hidden md:table-cell', cell: (u) => <span className="text-muted-foreground">{formatPhone(u.phone) || '—'}</span> },
        { head: 'Status', className: 'w-24 text-center max-sm:hidden', cell: () => active },
      ]}
      empty={{ title: 'Nenhum usuário encontrado', none: 'Nenhum usuário ativo.', tryOther: 'Tente buscar por outro nome ou e-mail.' }}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}
