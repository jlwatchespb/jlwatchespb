import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { listItemTypes } from '@/lib/domain/item-types';
import { ItemTypeCard } from '@/components/app/item-types-panel';
import { ButtonLink } from '@/components/ui/button';
import { PageHeader, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Tipos de mercadoria' };

export default async function ItemTypesPage() {
  const { supabase } = await requireSession();
  const types = await listItemTypes(supabase);
  return (
    <div>
      <PageHeader title="Tipos de mercadoria" action={<ButtonLink href="/app/configuracoes/tipos/novo" size="sm">Novo tipo</ButtonLink>} back="/app/configuracoes" />
      <SectionTitle>Tipos cadastrados</SectionTitle>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{types.map((t) => <ItemTypeCard key={t.code} type={t} />)}</div>
    </div>
  );
}
