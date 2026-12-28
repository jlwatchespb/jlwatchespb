// Quem entrou mas não está ativo para aqui (fora de /app para não entrar em ciclo com o login).
import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-forms';
import { LogoutButton } from '@/components/app/account-forms';

export const metadata: Metadata = { title: 'Acesso desativado' };

export default function InactivePage() {
  return (
    <AuthShell title="Seu acesso não está ativo">
      <p className="mb-6 text-center text-base text-slate-300">Peça a um usuário da JL Watches para ativar seu acesso na tela Usuários.</p>
      <LogoutButton />
    </AuthShell>
  );
}
