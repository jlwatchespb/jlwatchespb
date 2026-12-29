// Layout autenticado: sessão de usuário ativo obrigatória (o proxy já barra quem não entrou).
import type { ReactNode } from 'react';
import { requireSession } from '@/lib/auth/session';
import { loadSheet } from './_sheets/load';
import { AppShell } from '@/components/app/app-shell';

export default async function AppLayout({ children }: { children: ReactNode }) {
  await requireSession();
  async function loadAction(path: string) {
    'use server';
    return loadSheet(path);
  }
  return (
    <AppShell loadAction={loadAction}>
      {children}
    </AppShell>
  );
}
