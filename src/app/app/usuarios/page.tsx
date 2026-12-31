import type { Metadata } from 'next';
import { requireSession } from '@/lib/auth/session';
import { ButtonLink } from '@/components/ui/button';
import { RecordActions } from '@/components/app/record-actions';
import { Alert, Badge, PageHeader, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Usuários' };

export default async function TeamPage() {
  const { supabase, user } = await requireSession();
  const { data, error } = await supabase.from('profiles').select('id, full_name, email, is_active')
    .is('removed_at', null)
    .order('is_active', { ascending: false }).order('full_name');
  return (
    <div>
      <PageHeader title="Usuários" action={<ButtonLink size="sm" href="/app/usuarios/novo">Novo usuário</ButtonLink>} back="/app/configuracoes" />
      <p className="text-base text-slate-300">Todos os usuários ativos veem e movimentam os mesmos dados da loja e também podem gerenciar esta lista.</p>
      <SectionTitle>Quem tem acesso</SectionTitle>
      {error ? <Alert>Não consegui carregar os usuários agora.</Alert> : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {(data ?? []).map((m) => (
            <div key={m.id} className="flex items-center rounded-2xl border border-white/10 bg-white/6 pr-2">
              <ButtonLink variant="ghost" href={`/app/usuarios/${m.id}`} className="min-w-0 flex-1 justify-between p-4">
                <span className="min-w-0"><span className="block truncate">{m.full_name || 'Usuário'}{m.id === user.id ? ' (você)' : ''}</span>
                <span className="block truncate text-sm font-normal text-slate-400">{m.email}</span></span>
                <Badge tone={m.is_active ? 'emerald' : 'rose'}>{m.is_active ? 'Ativo' : 'Desativado'}</Badge>
              </ButtonLink>
              <RecordActions
                kind="profiles"
                recordId={m.id}
                name={m.full_name ? `${m.full_name} · ${m.email}` : m.email}
                blocked={m.id === user.id ? 'Você não pode excluir o próprio acesso.' : undefined}
                links={[{ label: 'Gerenciar acesso', href: `/app/usuarios/${m.id}` }]}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
