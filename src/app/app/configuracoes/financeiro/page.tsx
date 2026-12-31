import { requireSession } from '@/lib/auth/session';
import { accountOptions, cardBrands } from '@/lib/domain/finance';
import { FinanceSettings } from '@/components/app/finance/settings';
import { PageHeader } from '@/components/ui/layout';

export const metadata = { title: 'Cadastros financeiros' };

export default async function FinanceSettingsPage() {
  const { supabase } = await requireSession();
  const [options, brands] = await Promise.all([accountOptions(supabase), cardBrands(supabase)]);
  return (
    <>
      <PageHeader title="Cadastros financeiros" back="/app/configuracoes" />
      <FinanceSettings options={options} brands={brands} />
    </>
  );
}
