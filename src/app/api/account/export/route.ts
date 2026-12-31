import { createClient } from '@/lib/supabase/server';

const STORE_TABLES = [
  'customers', 'items', 'item_costs', 'deals', 'cash_movements',
  'loan_contracts', 'receivables', 'payables', 'installments',
  'finance_entries', 'finance_row_details', 'finance_options', 'finance_documents', 'finance_card_brands', 'finance_adjustments', 'purchase_payer_archive',
  'payments', 'adjustments', 'settlements', 'renegotiations',
  'loan_contract_documents', 'purchases', 'purchase_items', 'item_types',
] as const;

/** Exporta os dados da loja (RLS só libera usuário ativo). Percorre todas as páginas. */
export async function GET() {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return Response.json({ error: 'Faça login para exportar seus dados.' }, { status: 401 });

  const { data: active } = await supabase.rpc('is_active_member');
  if (active !== true) return Response.json({ error: 'Seu acesso está desativado.' }, { status: 403 });

  const sections: Record<string, unknown[]> = {};
  for (const table of STORE_TABLES) {
    const rows: unknown[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await supabase.from(table).select('*')
        .order(table === 'loan_contract_documents' ? 'issued_at' : 'created_at', { ascending: true }).range(offset, offset + 499);
      if (error) return Response.json({ error: 'Não foi possível exportar os dados agora.' }, { status: 503 });
      rows.push(...(data ?? []));
      if (!data || data.length < 500) break;
    }
    sections[table] = rows;
  }

  const dealItems: unknown[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await supabase.from('deal_items')
      .select('id,deal_id,item_id,direction,evaluated_value,created_at')
      .order('created_at', { ascending: true }).range(offset, offset + 499);
    if (error) return Response.json({ error: 'Não foi possível exportar os dados agora.' }, { status: 503 });
    dealItems.push(...(data ?? []));
    if (!data || data.length < 500) break;
  }
  sections.deal_items = dealItems;

  return new Response(JSON.stringify({ exported_at: new Date().toISOString(), ...sections }, null, 2), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="jl-watches-dados-${new Date().toISOString().slice(0, 10)}.json"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
