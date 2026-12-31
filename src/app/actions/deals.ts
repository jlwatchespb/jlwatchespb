// src/app/actions/deals.ts
// Ações manuais (formulário) de venda e troca.
// Formulário → DealCommand → validação → executeDealCommand → RPC
// atômica execute_deal_transaction. Mesmas regras de balanço, CMV, parcelamento, idempotência e auditoria.
'use server';

import type { SupabaseClient } from '@supabase/supabase-js';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { parseDateInput } from '@/lib/calendar';
import { createClient } from '@/lib/supabase/server';
import { executeDealCommand } from '@/lib/domain/command-executor';
import { buildManualSaleCommand, buildManualTradeCommand, CreateSaleInput, CreateTradeInput } from '@/lib/domain/manual-deal-commands';

export type { CreateSaleInput, CreateTradeInput } from '@/lib/domain/manual-deal-commands';

type DealActionResult = { dealId?: string; error?: string; alreadyExecuted?: boolean };

async function runManualDeal(build: () => ReturnType<typeof buildManualSaleCommand>): Promise<DealActionResult> {
  const supabase = (await createClient()) as unknown as SupabaseClient;
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Usuário não autenticado.' };

  const built = build();
  if (!built.ok) return { error: built.error };

  const res = await executeDealCommand(built.command, { supabase, userId: user.id, source: 'MANUAL_WEB' });
  if (!res.success) return { error: res.confirmationPrompt || res.humanSummary };
  return { dealId: res.dealId, alreadyExecuted: res.alreadyExecuted };
}

export async function createSaleAction(input: CreateSaleInput): Promise<DealActionResult> {
  return runManualDeal(() => buildManualSaleCommand(input));
}

export async function createTradeAction(input: CreateTradeInput): Promise<DealActionResult> {
  return runManualDeal(() => buildManualTradeCommand(input));
}

export async function editDealDetailsAction(id: string, version: string, date: string, notes: string) {
  const session = await actionSession();
  if (!session) return { error: NOT_AUTHENTICATED };
  if (typeof id !== 'string' || typeof version !== 'string' || typeof date !== 'string' || parseDateInput(date) !== date ||
      typeof notes !== 'string' || notes.length > 2000) {
    return { error: 'Confira a data e as observações.' };
  }
  const { error } = await session.supabase.rpc('edit_deal_details', {
    p_id: id, p_version: version, p_date: date, p_notes: notes.trim(),
  });
  if (!error) return { error: null };
  if (error.hint === 'STALE_DEAL') return { error: 'O registro mudou ou foi excluído. Reabra a ficha para conferir.' };
  if (error.hint === 'FUTURE_DATE') return { error: 'Escolha uma data até hoje.' };
  return { error: 'Não consegui salvar as alterações. Tente novamente.' };
}
