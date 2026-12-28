import type { Metadata } from 'next';
import { safeNextPath } from '@/lib/auth/redirects';
import { AuthShell, LoginForm } from '@/components/auth/auth-forms';

export const metadata: Metadata = { title: 'Entrar' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; erro?: string }> }) {
  const { next, erro } = await searchParams;
  const safeNext = next ? safeNextPath(next, '') : '';
  return (
    <AuthShell title="Entre na sua conta">
      <LoginForm next={safeNext || undefined} linkError={erro === 'link'} />
    </AuthShell>
  );
}
