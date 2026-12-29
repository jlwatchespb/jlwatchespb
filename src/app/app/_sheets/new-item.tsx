import { DialogHeader } from '@/components/ui/responsive-dialog';
import { requireSession } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/auth/redirects';
import { listItemTypes } from '@/lib/domain/item-types';
import { ItemForm } from '@/components/app/item-form';

export default async function NewItemPage({ searchParams }: { searchParams: Promise<{ voltar?: string }> }) {
  const { supabase } = await requireSession();
  const [{ voltar }, types] = await Promise.all([searchParams, listItemTypes(supabase)]);
  const returnTo = voltar ? safeNextPath(voltar, '') || undefined : undefined;
  return (
    <div>
      <DialogHeader title="Nova mercadoria" />
      <ItemForm types={types} returnTo={returnTo} />
    </div>
  );
}
