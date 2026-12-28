// Cria um usuário ATIVO da loja (use para o primeiro acesso; os demais são criados em Configurações → Usuários).
// Pergunta os dados no terminal: a senha não aparece na tela nem fica no histórico de comandos.
// Uso: npm run user:create
import readline from 'node:readline';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: '.env.local', quiet: true });
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.DATABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error('Faltam NEXT_PUBLIC_SUPABASE_URL e DATABASE_SERVICE_ROLE_KEY em .env.local.');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let hidden = false;
const write = rl._writeToOutput.bind(rl);
rl._writeToOutput = (text) => { if (!hidden) write(text); };
const ask = (question, secret = false) => new Promise((resolve) => {
  rl.question(question, (answer) => { if (hidden) process.stdout.write('\n'); hidden = false; resolve(answer); });
  hidden = secret;
});

async function main() {
  const fullName = (await ask('Nome: ')).trim();
  const email = (await ask('E-mail: ')).trim().toLowerCase();
  const password = await ask('Senha (mínimo 8, não aparece ao digitar): ', true);
  if (!fullName || !/^\S+@\S+\.\S+$/.test(email) || password.length < 8) throw new Error('Informe nome, e-mail válido e senha com pelo menos 8 caracteres.');
  if (await ask('Repita a senha: ', true) !== password) throw new Error('As senhas não são iguais.');

  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } });
  if (error) throw new Error(error.code === 'email_exists' ? 'Já existe um usuário com esse e-mail.' : error.message);
  const { data: active, error: activeError } = await admin.from('profiles').update({ is_active: true }).eq('id', data.user.id).select('id').maybeSingle();
  if (activeError || !active) {
    await admin.auth.admin.deleteUser(data.user.id);
    throw new Error('Não consegui ativar o usuário. Nada foi criado.');
  }
  console.log(`Pronto: ${fullName} já pode entrar.`);
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; }).finally(() => rl.close());
