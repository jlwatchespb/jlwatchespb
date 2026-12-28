// tests/e2e/auth.e2e.ts
// Autenticação: conta nova nasce sem acesso, login, senha errada, desativação e reset de senha. O reset usa link de recuperação gerado pelo admin, sem enviar e-mail.
// A proteção contra senhas vazadas (HaveIBeenPwned) é configuração do Auth no painel — ver relatório.

import assert from 'assert';
import { adminClient, anonClient, createTestUser, run, test, TestUser } from './helpers';

let user: TestUser;

test('conta criada direto na API do Supabase nasce inativa e não consegue se ativar nem ver a loja', async () => {
  const outsider = await createTestUser('auth-fora', { is_active: true, role: 'admin' }, { active: false });
  const own = await outsider.client.from('profiles').select('id, is_active');
  assert.deepStrictEqual(own.data, [{ id: outsider.id, is_active: false }], 'vê só o próprio perfil');
  for (const change of [{ is_active: true }, { full_name: 'Outro' }]) {
    const res = await outsider.client.from('profiles').update(change).eq('id', outsider.id).select('id');
    assert.ok(res.error || res.data.length === 0, JSON.stringify(change));
  }
  assert.strictEqual((await outsider.client.rpc('is_active_member')).data, false);
  assert.deepStrictEqual((await outsider.client.from('store_settings').select('name')).data, []);
});

test('usuário ativo não muda o próprio acesso nem o de um colega; pode corrigir o próprio nome', async () => {
  user = await createTestUser('auth');
  const colleague = await createTestUser('auth-colega');
  assert.strictEqual((await user.client.from('profiles').update({ is_active: false }).eq('id', colleague.id)).error?.code, '42501');
  const rename = await user.client.from('profiles').update({ full_name: 'Invadido' }).eq('id', colleague.id).select('id');
  assert.deepStrictEqual(rename.data, []);
  assert.ifError((await user.client.from('profiles').update({ full_name: 'Nome certo' }).eq('id', user.id)).error);
  const team = await user.client.from('profiles').select('id').in('id', [user.id, colleague.id]);
  assert.strictEqual(team.data?.length, 2, 'usuários ativos se veem');
});

test('desativar corta na hora quem já está logado e impede novo login; reativar devolve o acesso', async () => {
  const member = await createTestUser('auth-sai');
  const admin = adminClient();
  assert.strictEqual((await member.client.from('store_settings').select('name')).data?.length, 1);
  assert.ifError((await admin.from('profiles').update({ is_active: false }).eq('id', member.id)).error);
  assert.ifError((await admin.auth.admin.updateUserById(member.id, { ban_duration: '876000h' })).error);
  assert.deepStrictEqual((await member.client.from('store_settings').select('name')).data, [], 'sessão aberta perde os dados');
  assert.ok((await anonClient().auth.signInWithPassword({ email: member.email, password: member.password })).error);
  assert.ifError((await admin.auth.admin.updateUserById(member.id, { ban_duration: 'none' })).error);
  assert.ifError((await admin.from('profiles').update({ is_active: true }).eq('id', member.id)).error);
  assert.ifError((await anonClient().auth.signInWithPassword({ email: member.email, password: member.password })).error);
});

test('login com senha correta funciona e com senha errada falha', async () => {
  const ok = await anonClient().auth.signInWithPassword({ email: user.email, password: user.password });
  assert.ifError(ok.error);
  const bad = await anonClient().auth.signInWithPassword({ email: user.email, password: 'senha-errada-123' });
  assert.ok(bad.error);
});

test('reset de senha: link de recuperação → nova senha → login com a nova, a antiga para de funcionar', async () => {
  const { data: link, error } = await adminClient().auth.admin.generateLink({ type: 'recovery', email: user.email });
  assert.ifError(error);

  const client = anonClient();
  const verified = await client.auth.verifyOtp({ type: 'recovery', token_hash: link.properties.hashed_token });
  assert.ifError(verified.error);

  const newPassword = `Nova-${Math.random().toString(36).slice(2)}-Aa9!`;
  const updated = await client.auth.updateUser({ password: newPassword });
  assert.ifError(updated.error);

  assert.ifError((await anonClient().auth.signInWithPassword({ email: user.email, password: newPassword })).error);
  assert.ok((await anonClient().auth.signInWithPassword({ email: user.email, password: user.password })).error);
});

run('E2E: AUTENTICAÇÃO');
