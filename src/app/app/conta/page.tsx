import type { Metadata } from 'next';
import Link from 'next/link';
import { requireSession } from '@/lib/auth/session';
import { getProfile, getStoreSettings } from '@/lib/domain/app-data';
import { LogoutButton, PasswordForm, ProfileForm, StoreForm } from '@/components/app/account-forms';
import { FeedbackForm, StoreExport } from '@/components/app/account-privacy-actions';
import { ButtonLink } from '@/components/ui/button';
import { Card, PageHeader, Row, SectionTitle } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Conta' };

export default async function AccountPage() {
  const { supabase, user } = await requireSession();
  const [profile, store] = await Promise.all([getProfile(supabase, user.id, user.email ?? ''), getStoreSettings(supabase)]);

  return (
    <div className="mx-auto max-w-xl">
      <PageHeader title="Conta" back="/app" />

      <SectionTitle>Usuários</SectionTitle>
      <Card>
        <p className="mb-3 text-base text-slate-300">Crie acessos, troque senhas ou desative quem saiu da loja.</p>
        <ButtonLink href="/app/usuarios" variant="secondary" className="w-full">Gerenciar usuários</ButtonLink>
      </Card>

      <SectionTitle>Seus dados</SectionTitle>
      <Card>
        <Row label={<span className="whitespace-nowrap">E-mail</span>} value={<span className="[overflow-wrap:anywhere]">{profile.email}</span>} />
        <div className="mt-3"><ProfileForm fullName={profile.fullName} phone={profile.phone} /></div>
      </Card>

      <SectionTitle>Alterar senha</SectionTitle>
      <Card><PasswordForm /></Card>

      <SectionTitle>Dados da loja</SectionTitle>
      <Card>
        <p className="mb-4 text-sm text-slate-400">Aparecem como credor nos contratos de empréstimo e valem para todos os usuários.</p>
        <StoreForm {...store} />
      </Card>

      <SectionTitle>Exportar</SectionTitle>
      <Card><StoreExport /></Card>

      <SectionTitle>Suporte</SectionTitle>
      <div id="feedback"><Card>
        <Link href="/suporte" className="inline-flex min-h-11 items-center rounded-lg text-emerald-300 underline">Preciso de ajuda</Link>
        <h3 className="mb-3 mt-4 font-semibold text-white">Encontrou um problema?</h3>
        <FeedbackForm />
      </Card></div>

      <p className="mt-5 text-center text-xs text-slate-500">JL Watches · {process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 8) || 'local'}</p>
      <div className="mt-8"><LogoutButton /></div>
    </div>
  );
}
