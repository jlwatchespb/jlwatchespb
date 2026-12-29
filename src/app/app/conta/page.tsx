import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSession } from '@/lib/auth/session';
import { getProfile, getStoreSettings } from '@/lib/domain/app-data';
import { LogoutButton } from '@/components/app/account-forms';
import { StoreExport } from '@/components/app/account-privacy-actions';
import { ButtonLink } from '@/components/ui/button';
import { Card, PageHeader, Row, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Conta' };

export default async function AccountPage() {
  const { supabase, user } = await requireSession();
  const [profile, store] = await Promise.all([getProfile(supabase, user.id, user.email ?? ''), getStoreSettings(supabase)]);

  return (
    <div>
      <PageHeader title="Conta" back="/app" />

      <div className="grid gap-x-5 md:grid-cols-2 xl:grid-cols-3 [&>section]:flex [&>section]:flex-col [&>section>div:last-child]:flex-1">
        <section>
          <SectionTitle>Configurações</SectionTitle>
          <Card>
            <p className="mb-3 text-base text-slate-300">Tipos de mercadoria e usuários da loja.</p>
            <ButtonLink href="/app/configuracoes" variant="secondary" className="w-full">
              Abrir configurações
            </ButtonLink>
          </Card>
        </section>
        <section>
          <SectionTitle>Seus dados</SectionTitle>
          <Card>
            {profile.fullName && <Row label="Nome" value={profile.fullName} />}
            {profile.phone && <Row label="Telefone" value={profile.phone} />}
            <Row
              label={<span className="whitespace-nowrap">E-mail</span>}
              value={<span className="[overflow-wrap:anywhere]">{profile.email}</span>}
            />
            <div className="mt-3">
              <ButtonLink href="/app/conta/perfil" variant="secondary">
                Editar perfil
              </ButtonLink>
            </div>
          </Card>
        </section>
        <section>
          <SectionTitle>Alterar senha</SectionTitle>
          <Card>
            <ButtonLink href="/app/conta/senha" variant="secondary">
              Alterar senha
            </ButtonLink>
          </Card>
        </section>
        <section>
          <SectionTitle>Dados da loja</SectionTitle>
          <Card>
            <p className="mb-4 text-sm text-slate-400">Aparecem como credor nos contratos de empréstimo e valem para todos os usuários.</p>
            <Row label="Loja" value={store.name} />
            <ButtonLink href="/app/conta/loja" variant="secondary">
              Editar dados da loja
            </ButtonLink>
          </Card>
        </section>
        <section>
          <SectionTitle>Exportar</SectionTitle>
          <Card>
            <StoreExport />
          </Card>
        </section>
        <section>
          <SectionTitle>Suporte</SectionTitle>
          <div id="feedback">
            <Card>
              <Link href="/suporte" className="inline-flex min-h-11 items-center rounded-lg text-emerald-300 underline">
                Preciso de ajuda
              </Link>
              <h3 className="mb-3 mt-4 font-semibold text-white">Encontrou um problema?</h3>
              <ButtonLink href="/app/conta/feedback" variant="secondary">
                Enviar relato
              </ButtonLink>
            </Card>
          </div>
        </section>
      </div>

      <p className="mt-5 text-center text-xs text-slate-500">JL Watches · {process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) || 'local'}</p>
      <div className="mt-8 max-w-xs">
        <LogoutButton />
      </div>
    </div>
  );
}
