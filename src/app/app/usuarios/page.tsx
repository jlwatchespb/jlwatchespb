import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { MemberCard, NewMemberForm } from '@/components/app/team-panel';
import { Alert, Card, PageHeader, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Usuários' };

export default async function TeamPage() {
  const { supabase, user } = await requireSession();
  const { data, error } = await supabase.from('profiles').select('id, full_name, email, is_active')
    .order('is_active', { ascending: false }).order('full_name');
  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Usuários" back="/app/configuracoes" />
      <p className="text-base text-slate-300">Todos os usuários ativos veem e movimentam os mesmos dados da loja e também podem gerenciar esta lista.</p>
      <SectionTitle>Quem tem acesso</SectionTitle>
      {error ? <Alert>Não consegui carregar os usuários agora.</Alert> : (
        <div className="space-y-3">
          {(data ?? []).map((m) => <MemberCard key={m.id} member={{ id: m.id, fullName: m.full_name || 'Usuário', email: m.email, active: m.is_active, self: m.id === user.id }} />)}
        </div>
      )}
      <SectionTitle>Novo usuário</SectionTitle>
      <Card><NewMemberForm /></Card>
    </div>
  );
}
