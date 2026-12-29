import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { listSuppliers } from '@/lib/domain/suppliers';
import { SupplierCard } from '@/components/app/suppliers-panel';
import { ButtonLink } from '@/components/ui/button';
import { EmptyState, PageHeader, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Fornecedores' };

export default async function SuppliersPage() {
  const { supabase } = await requireSession();
  const suppliers = await listSuppliers(supabase);
  return (
    <div>
      <PageHeader title="Fornecedores" action={<ButtonLink href="/app/configuracoes/fornecedores/novo" size="sm">Novo fornecedor</ButtonLink>} back="/app/configuracoes" />
      {suppliers.length === 0 ? (
        <EmptyState title="Nenhum fornecedor ainda." text="Cadastre quem vende ou envia as mercadorias para escolher nos pedidos de compra." />
      ) : (
        <>
          <SectionTitle>Fornecedores cadastrados</SectionTitle>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{suppliers.map((s) => <SupplierCard key={s.id} supplier={s} />)}</div>
        </>
      )}
    </div>
  );
}
