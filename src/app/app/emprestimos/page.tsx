import type { Metadata } from 'next';
import { Records, RecordLink, Cell } from '@/components/ui/records';
import { Plus } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { listLoans } from '@/lib/domain/app-data';
import { formatBRL, formatShortDate } from '@/lib/format';
import { Badge, EmptyState, PageHeader } from '@/components/ui/layout';
import { ButtonLink } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Empréstimos' };

export default async function LoansPage() {
  const { supabase } = await requireSession();
  const loans = await listLoans(supabase);
  const open = loans.filter((l) => l.balance > 0);
  const totalOpen = open.reduce((acc, l) => acc + l.balance, 0);

  return (
    <div>
      <PageHeader
        title="Empréstimos"
        back="/app"
        subtitle={loans.length > 0 ? `${open.length} em aberto · falta receber ${formatBRL(totalOpen)}` : undefined}
        action={
          <ButtonLink href="/app/emprestimos/novo" size="sm">
            <Plus className="h-5 w-5" aria-hidden /> Novo
          </ButtonLink>
        }
      />
      {loans.length === 0 ? (
        <EmptyState title="Nenhum empréstimo ainda." text="Registre um empréstimo.">
          <ButtonLink href="/app/emprestimos/novo">Emprestar</ButtonLink>
        </EmptyState>
      ) : (
        <Records label="Lista de empréstimos" columns={['Cliente', 'Principal', 'Com juros', 'Saldo', 'Próxima parcela', 'Situação']}>
          {loans.map((l) => (
            <tr key={l.id}>
              <Cell label="Cliente">
                <RecordLink href={`/app/emprestimos/${l.id}`}>{l.customerName}</RecordLink>
              </Cell>
              <Cell label="Principal">{formatBRL(l.principal)}</Cell>
              <Cell label="Com juros">{formatBRL(l.total)}</Cell>
              <Cell label="Saldo">
                <span className={l.balance ? 'text-amber-300' : ''}>{formatBRL(l.balance)}</span>
              </Cell>
              <Cell label="Próxima parcela">{l.nextInstallment ? formatShortDate(l.nextInstallment.dueDate) : '—'}</Cell>
              <Cell label="Situação">
                <Badge tone={l.statusLabel === 'Quitado' ? 'emerald' : l.statusLabel === 'Atrasado' ? 'rose' : 'sky'}>{l.statusLabel}</Badge>
              </Cell>
            </tr>
          ))}
        </Records>
      )}
    </div>
  );
}
