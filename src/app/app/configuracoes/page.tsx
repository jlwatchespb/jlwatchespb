import type { Metadata } from 'next';
import Link from 'next/link';
import { ChevronRight, Landmark, ListChecks, Tags, Truck, Users } from 'lucide-react';
import { requireSession } from '@/lib/auth/session';
import { PageHeader } from '@/components/ui/layout';

export const metadata: Metadata = { title: 'Configurações' };

const SECTIONS = [
  { href: '/app/configuracoes/financeiro', icon: Landmark, title: 'Financeiro', text: 'Contas bancárias, caixa, categorias e formas de pagamento' },
  { href: '/app/configuracoes/tipos', icon: Tags, title: 'Tipos de mercadoria', text: 'Relógio, celular, peça… usados no estoque e nas compras' },
  { href: '/app/configuracoes/status', icon: ListChecks, title: 'Status do pedido', text: 'As etapas de uma compra e a cor de cada uma na lista' },
  { href: '/app/configuracoes/fornecedores', icon: Truck, title: 'Fornecedores', text: 'Quem vende ou envia as mercadorias, escolhido nos pedidos de compra' },
  { href: '/app/usuarios', icon: Users, title: 'Usuários', text: 'Crie acessos, troque senhas ou desative quem saiu da loja' },
];

export default async function SettingsPage() {
  await requireSession();
  return (
    <div>
      <PageHeader title="Configurações" back="/app/conta" />
      <ul className="grid gap-4 md:grid-cols-2">
        {SECTIONS.map(({ href, icon: Icon, title, text }) => (
          <li key={href}>
            <Link href={href} className="flex min-h-16 items-center gap-3 rounded-2xl border border-white/10 bg-slate-900/70 p-4 hover:border-white/20">
              <Icon className="h-6 w-6 shrink-0 text-emerald-300" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-semibold text-white">{title}</span>
                <span className="block text-sm text-slate-400">{text}</span>
              </span>
              <ChevronRight className="h-5 w-5 shrink-0 text-slate-400" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
