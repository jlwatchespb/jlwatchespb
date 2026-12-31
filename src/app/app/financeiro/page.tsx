import { FinancePanel } from '@/components/app/finance/finance-panel';
import { requireSession } from '@/lib/auth/session';

export const metadata = { title: 'Financeiro' };

export default async function FinancePage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string; conta?: string; situacao?: string }>;
}) {
  await requireSession();
  const params = await searchParams;
  const aba = typeof params.aba === 'string' ? params.aba : undefined;
  const conta = typeof params.conta === 'string' ? params.conta : undefined;
  const situacao = typeof params.situacao === 'string' ? params.situacao : undefined;
  return (
    <FinancePanel key={[aba, conta, situacao].join('/')} initialTab={aba} initialAccount={conta} initialStatus={situacao} />
  );
}
