import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Landmark, Package, Receipt, Users } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { getDashboard, getProfile } from '@/lib/domain/app-data';
import { firstName, formatBRL } from '@/lib/format';
import { QuickActionsGrid } from '@/components/app/quick-actions-grid';
import { OnboardingCard } from '@/components/app/onboarding-card';
import { Stat } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Início' };

export default async function HomePage() {
  const { supabase, user } = await requireSession();
  const [profile, indicators, customers, items, sales] = await Promise.all([
    getProfile(supabase, user.id, user.email ?? ''),
    getDashboard(supabase),
    supabase.from('customers').select('id', { count: 'exact', head: true }),
    supabase.from('items').select('id', { count: 'exact', head: true }),
    supabase.from('deals').select('id', { count: 'exact', head: true }).eq('deal_type', 'venda'),
  ]);
  const name = firstName(profile.fullName);
  const money = (v: number | undefined) => (indicators ? formatBRL(v ?? 0) : '—');

  return (
    <div>
      <h1 className="text-2xl font-bold text-white">{name ? `Olá, ${name}` : 'Olá'}</h1>
      <section aria-label="Resumo" className="mt-7 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Link href="/app/financeiro?aba=in" className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 hover:border-white/20">
          <Stat label="A receber" value={money(indicators?.naRua)} tone="amber" />
        </Link>
        <Link href="/app/financeiro?aba=in&situacao=overdue" className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 hover:border-white/20">
          <Stat label="Atrasado" value={money(indicators?.atrasado)} tone="rose" />
        </Link>
        <Link href="/app/estoque" className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 hover:border-white/20">
          <Stat label="Em mercadoria" value={money(indicators?.emMercadoria)} tone="sky" />
        </Link>
        <Link href="/app/vendas" className="rounded-2xl border border-white/10 bg-slate-900/70 p-4 hover:border-white/20">
          <Stat label="Ganhei este mês" value={money(indicators?.quantoGanhouMes)} tone="emerald" />
        </Link>
      </section>
      {!indicators ? <p className="mt-2 text-sm text-slate-500">Não consegui carregar o resumo agora.</p> : null}

      <OnboardingCard hasCustomer={(customers.count ?? 0) > 0} hasItem={(items.count ?? 0) > 0} hasSale={(sales.count ?? 0) > 0} />

      <section aria-labelledby="quick-actions-title" className="mt-7">
        <h2 id="quick-actions-title" className="mb-3 text-lg font-semibold text-white">
          O que você quer fazer?
        </h2>
        <QuickActionsGrid />
      </section>
      <h2 className="mb-3 mt-7 lg:hidden text-lg font-semibold text-white">Consultar</h2>
      <div className="grid grid-cols-2 gap-3 lg:hidden">
        <SmallShortcut href="/app/clientes" icon={<Users className="h-6 w-6" aria-hidden />} label="Clientes" />
        <SmallShortcut href="/app/estoque" icon={<Package className="h-6 w-6" aria-hidden />} label="Estoque" />
        <SmallShortcut href="/app/vendas" icon={<Receipt className="h-6 w-6" aria-hidden />} label="Vendas" />
        <SmallShortcut href="/app/financeiro" icon={<Landmark className="h-6 w-6" aria-hidden />} label="Financeiro" />
      </div>
    </div>
  );
}

function SmallShortcut({ href, icon, label }: { href: string; icon: ReactNode; label: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-14 items-center gap-3 rounded-2xl border border-white/10 bg-white/3 px-4 text-base font-semibold text-slate-100 hover:bg-white/7"
    >
      <span className="text-slate-400">{icon}</span>
      {label}
    </Link>
  );
}
