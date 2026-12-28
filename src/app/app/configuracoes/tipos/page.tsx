import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { listItemTypes } from '@/lib/domain/item-types';
import { ItemTypeCard, NewItemTypeForm } from '@/components/app/item-types-panel';
import { Card, PageHeader, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Tipos de mercadoria' };

export default async function ItemTypesPage() {
  const { supabase } = await requireSession();
  const types = await listItemTypes(supabase);
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Tipos de mercadoria" back="/app/configuracoes" />
      <SectionTitle>Novo tipo</SectionTitle>
      <Card><NewItemTypeForm /></Card>
      <SectionTitle>Tipos cadastrados</SectionTitle>
      <div className="space-y-3">{types.map((t) => <ItemTypeCard key={t.code} type={t} />)}</div>
    </div>
  );
}
