// tests/e2e/helpers.ts
// Infraestrutura dos testes de integração contra o Supabase real.
// Cada teste cria usuários descartáveis (@figocrm.test) e limpa tudo ao final.
// Todos os usuários ativos dividem os dados da loja: por isso as suítes rodam UMA POR VEZ e se
// recusam a rodar num banco que já tenha usuários reais (o teste mexeria nos dados deles).

import path from 'path';
import dotenv from 'dotenv';
import pg from 'pg';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), quiet: true });

export const env = {
  url: process.env.NEXT_PUBLIC_SUPABASE_URL || '',
  anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
  serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.DATABASE_SERVICE_ROLE_KEY || '',
  dbUrl: process.env.DATABASE_DIRECT_CONNECTION_STRING || process.env.DATABASE_URL || '',
};

export function dbClient(): pg.Client {
  const dbHost = new URL(env.dbUrl).hostname;
  const ssl = dbHost === '127.0.0.1' || dbHost === 'localhost' ? false : { rejectUnauthorized: false };
  return new pg.Client({ connectionString: env.dbUrl, ssl });
}

export function assertEnv(): void {
  const missing = Object.entries(env).filter(([, v]) => !v).map(([k]) => k);
  if (missing.length > 0) {
    console.error(`Variáveis ausentes para testes E2E: ${missing.join(', ')}`);
    process.exit(2);
  }
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false } };

export function anonClient(): SupabaseClient {
  return createClient(env.url, env.anonKey, noSession);
}

export function adminClient(): SupabaseClient {
  return createClient(env.url, env.serviceKey, noSession);
}

export interface TestUser {
  id: string;
  email: string;
  password: string;
  client: SupabaseClient;
}

const createdUserIds: string[] = [];

export async function createTestUser(label: string, metadata: Record<string, unknown> = {}, options: { active?: boolean } = {}): Promise<TestUser> {
  const email = `e2e-${label}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@figocrm.test`;
  const password = `E2e-${Math.random().toString(36).slice(2)}-Aa1!`;
  const admin = adminClient();

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: `E2E ${label}`, ...metadata },
  });
  if (error || !data.user) throw new Error(`Falha ao criar usuário de teste: ${error?.message}`);
  createdUserIds.push(data.user.id);
  // Conta nova nasce inativa; na aplicação quem ativa é a tela Usuários
  if (options.active !== false) {
    const { error: activeError } = await admin.from('profiles').update({ is_active: true }).eq('id', data.user.id);
    if (activeError) throw new Error(`Falha ao ativar usuário de teste: ${activeError.message}`);
  }

  const client = anonClient();
  const { error: signInError } = await client.auth.signInWithPassword({ email, password });
  if (signInError) throw new Error(`Falha no login do usuário de teste: ${signInError.message}`);

  return { id: data.user.id, email, password, client };
}

/** Inclui na limpeza um usuário criado pela tela (só e-mails de teste). */
export async function trackTestUser(email: string): Promise<void> {
  const rows = await sql<{ id: string }>(`SELECT id FROM auth.users WHERE email = $1 AND email LIKE '%@figocrm.test'`, [email]);
  if (rows.length !== 1) throw new Error('Usuário de teste não encontrado.');
  createdUserIds.push(rows[0].id);
}

// Ordem respeita FKs com ON DELETE RESTRICT (payments → installments, deals → customers).
const CLEANUP_ORDER = [
  'finance_documents',
  'payments',
  'adjustments',
  'cash_movements',
  'settlements',
  'installments',
  'renegotiations',
  'receivables',
  'loan_contract_documents',
  'loan_contracts',
  'payables',
  'finance_entries',
  'conversation_context',
  'ai_interactions',
  'ai_telemetry',
  'voice_rate_limits',
  'feedback_reports',
  'audit_log',
];

/** Apaga os usuários de teste e tudo o que eles registraram. Também serve para zerar a loja entre cenários. */
export async function cleanupTestUsers(): Promise<void> {
  if (createdUserIds.length === 0) return;
  const userIds = [...createdUserIds];
  const db = dbClient();
  await db.connect();
  try {
    // Tabela a tabela para todos: um usuário pode ter recebido a dívida registrada por outro
    await db.query('BEGIN');
    await db.query('DELETE FROM private.finance_requests WHERE actor = ANY($1)', [userIds]);
    for (const table of CLEANUP_ORDER) await db.query(`DELETE FROM public.${table} WHERE user_id = ANY($1)`, [userIds]);
    await db.query('DELETE FROM public.deal_items WHERE deal_id IN (SELECT id FROM public.deals WHERE user_id = ANY($1))', [userIds]);
    for (const table of ['deals', 'item_costs', 'items', 'customers']) await db.query(`DELETE FROM public.${table} WHERE user_id = ANY($1)`, [userIds]);
    await db.query('DELETE FROM public.purchases WHERE user_id = ANY($1) OR stocked_by = ANY($1)', [userIds]);
    for (const table of ['item_types', 'purchase_statuses']) await db.query(`DELETE FROM public.${table} WHERE name ILIKE '%teste'`);
    await db.query("DELETE FROM public.suppliers WHERE title ILIKE '%teste' OR title IS NULL");
    await db.query('DELETE FROM public.profiles WHERE id = ANY($1)', [userIds]);
    await db.query('DELETE FROM auth.users WHERE id = ANY($1)', [userIds]);
    await db.query('COMMIT');
    createdUserIds.length = 0;
  } catch (err) {
    await db.query('ROLLBACK');
    throw err;
  } finally {
    await db.end();
  }
}

/** A loja é única: rodar os testes num banco em uso misturaria dados de teste com os reais. */
async function assertDisposableStore(): Promise<void> {
  const [{ people }] = await sql<{ people: number }>(`SELECT count(*)::int AS people FROM auth.users WHERE email IS NULL OR email NOT LIKE '%@figocrm.test'`);
  if (people > 0) {
    console.error(`Este banco tem ${people} usuário(s) real(is). Use um banco só de testes (ex.: supabase start).`);
    process.exit(2);
  }
}

// Mini test runner sem dependências externas
type TestFn = () => Promise<void>;
const tests: Array<{ name: string; fn: TestFn }> = [];

export function test(name: string, fn: TestFn): void {
  tests.push({ name, fn });
}

export async function run(title: string): Promise<void> {
  assertEnv();
  await assertDisposableStore();
  console.log(`\n${title}\n${'─'.repeat(title.length)}`);
  let failed = 0;
  try {
    for (const t of tests) {
      try {
        await t.fn();
        console.log(`  \x1b[32m✓\x1b[0m ${t.name}`);
      } catch (err) {
        failed++;
        console.error(`  \x1b[31m✗\x1b[0m ${t.name}\n    ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } finally {
    await cleanupTestUsers();
  }
  console.log(`\n${tests.length - failed}/${tests.length} testes passaram.`);
  if (failed > 0) process.exit(1);
}

/** SQL direto como postgres (sem RLS, sem regras de acesso) — só para preparar cenários. */
export async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
  const db = dbClient();
  await db.connect();
  try {
    return (await db.query(query, params)).rows as T[];
  } finally {
    await db.end();
  }
}

export async function seedCustomer(user: TestUser, name: string): Promise<string> {
  const { data, error } = await user.client.from('customers').insert({ user_id: user.id, name }).select('id').single();
  if (error) throw new Error(`seedCustomer: ${error.message}`);
  return data.id;
}

export async function seedItem(user: TestUser, name: string, acquisitionCost: number): Promise<string> {
  const { data, error } = await user.client
    .from('items')
    .insert({ user_id: user.id, name, acquisition_cost: acquisitionCost, status: 'disponivel' })
    .select('id')
    .single();
  if (error) throw new Error(`seedItem: ${error.message}`);
  return data.id;
}

/** Somente para recriar dados históricos no banco descartável. A API não permite novos contratos. */
export async function seedLegacyLoan(user: TestUser, payload: object) {
  if (!createdUserIds.includes(user.id)) throw new Error('Usuário fora da base de testes.');
  const db = dbClient();
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [user.id]);
    const {rows} = await db.query('SELECT public.create_loan_contract($1::jsonb) AS result', [payload]);
    await db.query('COMMIT');
    return rows[0].result as { loan_contract_id: string; receivable_id: string; already_executed?: boolean };
  } finally {
    await db.end();
  }
}
