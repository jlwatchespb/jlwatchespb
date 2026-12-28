// Layout autenticado: sessão de usuário ativo obrigatória (o proxy já barra quem não entrou).
import type { ReactNode } from 'react';
import { requireSession } from '@/lib/auth/session';
import { AppShell } from '@/components/app/app-shell';

export default async function AppLayout({ children }: { children: ReactNode }) {
  await requireSession();
  return <AppShell>{children}</AppShell>;
}
