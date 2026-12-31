// src/app/actions/team.ts
// Usuários da JL Watches (todos têm o mesmo poder) e dados da loja usados nos contratos.
// Toda ação confere antes que quem pediu é um usuário ATIVO; só então usa o cliente service_role.
'use server';

import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthState } from '@/app/auth/actions';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { validateNewPassword } from '@/lib/security/pwned-password';
import { createAdminClient } from '@/lib/supabase/admin';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// O Supabase não tem bloqueio "para sempre"; 100 anos equivale a isso
const BLOCKED = '876000h';
const UNAVAILABLE = 'Não consegui concluir agora. Tente de novo.';

type TeamResult = { ok: true } | { ok: false; error: string };

async function audit(supabase: SupabaseClient, authorId: string, targetId: string, action: string, after: Record<string, unknown>) {
  const { error } = await supabase.from('audit_log').insert({
    user_id: authorId, entity_name: 'profiles', entity_id: targetId, action_type: action, source: 'MANUAL_WEB', payload_after: after,
  });
  if (error) console.error('[team] auditoria não gravada:', error.message);
}

export async function createMemberAction(prevState: AuthState | null, formData: FormData): Promise<AuthState & { memberId?: string }> {
  const session = await actionSession();
  if (!session) return { error: NOT_AUTHENTICATED };
  const admin = createAdminClient();
  if (!admin) return { error: UNAVAILABLE };

  const fullName = String(formData.get('fullName') || '').trim().slice(0, 120);
  const email = String(formData.get('email') || '').trim().toLowerCase();
  const password = String(formData.get('password') || '');
  if (!fullName || !/^\S+@\S+\.\S+$/.test(email)) return { error: 'Informe o nome e um e-mail válido.' };
  if (password.length < 8) return { error: 'A senha precisa ter pelo menos 8 caracteres.' };
  const passwordError = await validateNewPassword(password);
  if (passwordError) return { error: passwordError };

  const { data, error } = await admin.auth.admin.createUser({
    email, password, email_confirm: true, user_metadata: { full_name: fullName },
  });
  if (error || !data.user) {
    return { error: error?.code === 'email_exists' ? 'Já existe um usuário com esse e-mail.' : UNAVAILABLE };
  }
  const { data: activated, error: activeError } = await admin.from('profiles').update({ is_active: true }).eq('id', data.user.id).select('id').maybeSingle();
  if (activeError || !activated) {
    await admin.auth.admin.deleteUser(data.user.id);
    return { error: UNAVAILABLE };
  }
  await audit(session.supabase, session.user.id, data.user.id, 'CREATE_USER', { email, full_name: fullName });
  revalidatePath('/app/usuarios');
  return { success: true, memberId: data.user.id, message: `${fullName} já pode entrar com o e-mail e a senha informados.` };
}

export async function setMemberActiveAction(memberId: string, active: boolean): Promise<TeamResult> {
  const session = await actionSession();
  if (!session) return { ok: false, error: NOT_AUTHENTICATED };
  if (typeof memberId !== 'string' || !UUID.test(memberId) || typeof active !== 'boolean') return { ok: false, error: 'Usuário inválido.' };
  // Impede também que o último usuário ativo tranque a loja para fora
  if (memberId === session.user.id) return { ok: false, error: 'Você não pode desativar o próprio acesso.' };
  const admin = createAdminClient();
  if (!admin) return { ok: false, error: UNAVAILABLE };

  // O perfil inativo já corta o acesso aos dados na hora; o bloqueio impede novos logins
  const { data, error } = await admin.from('profiles').update({ is_active: active }).eq('id', memberId).is('removed_at', null).select('id').maybeSingle();
  if (error) return { ok: false, error: UNAVAILABLE };
  if (!data) return { ok: false, error: 'Usuário não encontrado.' };
  const { error: banError } = await admin.auth.admin.updateUserById(memberId, { ban_duration: active ? 'none' : BLOCKED });
  if (banError) {
    if (active) await admin.from('profiles').update({ is_active: false }).eq('id', memberId);
    return { ok: false, error: active ? UNAVAILABLE : 'O acesso aos dados foi cortado, mas não consegui bloquear o login. Tente de novo.' };
  }
  await audit(session.supabase, session.user.id, memberId, active ? 'ACTIVATE_USER' : 'DEACTIVATE_USER', { is_active: active });
  revalidatePath('/app/usuarios');
  return { ok: true };
}

export async function resetMemberPasswordAction(memberId: string, password: string): Promise<TeamResult> {
  const session = await actionSession();
  if (!session) return { ok: false, error: NOT_AUTHENTICATED };
  if (typeof memberId !== 'string' || !UUID.test(memberId) || typeof password !== 'string') return { ok: false, error: 'Usuário inválido.' };
  if (password.length < 8) return { ok: false, error: 'A senha precisa ter pelo menos 8 caracteres.' };
  const passwordError = await validateNewPassword(password);
  if (passwordError) return { ok: false, error: passwordError };
  const admin = createAdminClient();
  if (!admin) return { ok: false, error: UNAVAILABLE };
  const { data: member, error: lookupError } = await session.supabase.from('profiles').select('id').eq('id', memberId).is('removed_at', null).maybeSingle();
  if (lookupError || !member) return { ok: false, error: 'Usuário não encontrado.' };
  const { error } = await admin.auth.admin.updateUserById(memberId, { password });
  if (error) return { ok: false, error: UNAVAILABLE };
  await audit(session.supabase, session.user.id, memberId, 'RESET_USER_PASSWORD', {});
  return { ok: true };
}

export async function updateStoreAction(prevState: AuthState | null, formData: FormData): Promise<AuthState> {
  const session = await actionSession();
  if (!session) return { error: NOT_AUTHENTICATED };
  const text = (key: string, max: number) => String(formData.get(key) || '').trim().slice(0, max);
  const name = text('name', 120);
  const document = text('document', 20);
  if (!name) return { error: 'Informe o nome da loja.' };
  if (document && (!/^[0-9./-]+$/.test(document) || ![11, 14].includes(document.replace(/\D/g, '').length))) {
    return { error: 'Informe um CPF com 11 dígitos ou CNPJ com 14 dígitos.' };
  }
  const { data, error } = await session.supabase.from('store_settings')
    .update({ name, document: document || null, address: text('address', 300) || null, phone: text('phone', 30) || null })
    .eq('id', true).select('name').maybeSingle();
  if (error || !data) return { error: 'Não consegui salvar. Tente de novo.' };
  revalidatePath('/app', 'layout');
  return { success: true, message: 'Dados da loja salvos.' };
}
