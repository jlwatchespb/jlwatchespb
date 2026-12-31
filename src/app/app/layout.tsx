import { paymentOptions } from '@/lib/domain/finance';
import { PaymentProvider } from '@/components/app/finance/payment-fields';
// Layout autenticado: sessão de usuário ativo obrigatória (o proxy já barra quem não entrou).
import type { ReactNode } from 'react';
import { requireSession } from '@/lib/auth/session';
import { loadSheet } from './_sheets/load';
import { AppShell } from '@/components/app/app-shell';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const { supabase } = await requireSession();
  const options = await paymentOptions(supabase);
  async function loadAction(path: string) {
    'use server';
    return loadSheet(path);
  }
  return (
    <PaymentProvider options={options}>
      <AppShell loadAction={loadAction}>
        {children}
      </AppShell>
    </PaymentProvider>
  );
}
