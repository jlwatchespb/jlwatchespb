// Custo de IA por usuário. Requer DATABASE_DIRECT_CONNECTION_STRING em .env.local.
// Uso: npm run report:ai-usage -- --days=30 --json=arquivo.json
// USD_BRL é uma estimativa configurável; estimated_cost_usd já inclui STT e LLM.
import fs from 'node:fs';
import pg from 'pg';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local', quiet: true });
const args = Object.fromEntries(process.argv.slice(2).map((arg) => arg.replace(/^--/, '').split('=')));
const days = Number(args.days ?? 30);
const usdBrl = Number(process.env.USD_BRL || 5.4);
if (!Number.isInteger(days) || days < 1 || days > 365 || !Number.isFinite(usdBrl) || usdBrl <= 0)
  throw new Error('Parâmetros days ou USD_BRL inválidos.');

const client = new pg.Client({
  connectionString: process.env.DATABASE_DIRECT_CONNECTION_STRING || process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});
try {
  await client.connect();
  const { rows } = await client.query(`
    SELECT p.full_name AS usuario, count(t.*)::int AS comandos,
      count(*) FILTER (WHERE t.input_type = 'audio')::int AS por_voz,
      round(coalesce(sum(t.audio_duration_seconds), 0)::numeric / 60, 2)::float8 AS minutos_audio,
      coalesce(sum(t.estimated_cost_usd), 0)::float8 AS custo_usd
    FROM public.profiles p
    LEFT JOIN public.ai_telemetry t ON t.user_id = p.id AND t.created_at >= now() - make_interval(days => $1)
    GROUP BY p.id, p.full_name ORDER BY custo_usd DESC`, [days]);
  const usuarios = rows.map((r) => ({ ...r, custo_usd: Number(r.custo_usd.toFixed(4)), custo_brl: Number((r.custo_usd * usdBrl).toFixed(2)) }));
  console.log(`Custo de IA por usuário — últimos ${days} dias; câmbio estimado ${usdBrl} BRL/USD`);
  console.table(usuarios);
  if (typeof args.json === 'string') fs.writeFileSync(args.json, JSON.stringify({ days, usdBrl, usuarios }, null, 2));
} finally {
  await client.end();
}
