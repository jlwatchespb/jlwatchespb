// src/lib/auth/session.ts
// Sessão do usuário nas páginas (Server Components) e nas Server Actions.

import { redirect } from 'next/navigation';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';

export interface Session {
  supabase: SupabaseClient;
  user: User;
}

async function isActiveMember(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_active_member');
  if (error) throw new Error('Não foi possível verificar o acesso agora.');
  return data === true;
}

/** Página protegida: sem sessão volta para o login; usuário desativado vê o aviso (o banco também barra). */
export async function requireSession(): Promise<Session> {
  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');
  if (!(await isActiveMember(supabase))) redirect('/acesso-desativado');
  return { supabase, user };
}

/** Server Action: nunca redireciona no meio de uma mutação; devolve null e a ação responde com erro. */
export async function actionSession(): Promise<Session | null> {
  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data: { user } } = await supabase.auth.getUser();
  return user && (await isActiveMember(supabase)) ? { supabase, user } : null;
}

export const NOT_AUTHENTICATED = 'Sua sessão terminou. Entre de novo.';
