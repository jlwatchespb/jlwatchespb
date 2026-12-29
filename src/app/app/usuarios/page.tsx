import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { ButtonLink } from '@/components/ui/button';
import { Alert, Badge, PageHeader, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Usuários' };

export default async function TeamPage() {
  const { supabase, user } = await requireSession();
  const { data, error } = await supabase.from('profiles').select('id, full_name, email, is_active')
    .order('is_active', { ascending: false }).order('full_name');
  return (
    <div>
      <PageHeader title="Usuários" action={<ButtonLink size="sm" href="/app/usuarios/novo">Novo usuário</ButtonLink>} back="/app/configuracoes" />
      <p className="text-base text-slate-300">Todos os usuários ativos veem e movimentam os mesmos dados da loja e também podem gerenciar esta lista.</p>
      <SectionTitle>Quem tem acesso</SectionTitle>
      {error ? <Alert>Não consegui carregar os usuários agora.</Alert> : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(data ?? []).map((m) => <ButtonLink key={m.id} variant="secondary" href={`/app/usuarios/${m.id}`} className="min-w-0 justify-between p-4">
            <span className="min-w-0"><span className="block truncate">{m.full_name || 'Usuário'}{m.id === user.id ? ' (você)' : ''}</span>
            <span className="block truncate text-sm font-normal text-slate-400">{m.email}</span></span>
            <Badge tone={m.is_active ? 'emerald' : 'rose'}>{m.is_active ? 'Ativo' : 'Desativado'}</Badge>
          </ButtonLink>)}
        </div>
      )}
    </div>
  );
}
