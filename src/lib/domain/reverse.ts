import type { SupabaseClient } from '@supabase/supabase-js';
import { formatBRL } from '@/lib/format';
import { reverseSettlement } from './financial-operations';

export async function reverseAndDescribe(supabase: SupabaseClient, settlementId: string, customerName: string | undefined, reason: string) {
  const res = await reverseSettlement(supabase, { settlementId, reason: reason.slice(0, 500), source: 'manual' });
  if (!res.success) {
    return {
      success: false as const,
      errorCode: res.installmentReplaced ? ('validation' as const) : ('internal' as const),
      error: res.error,
      humanResponse: res.installmentReplaced
        ? 'Não dá pra desfazer. Essas parcelas foram renegociadas depois.'
        : 'Não consegui registrar. Nada foi alterado.',
    };
  }
  const what = res.kind === 'adjustment' ? 'abatimento' : 'pagamento';
  const who = customerName ? ` do ${customerName}` : '';
  const operation = `${what} de ${formatBRL(res.amount)}${who}`;
  return {
    success: true as const,
    id: res.reversalSettlementId,
    humanResponse: res.alreadyReversed
      ? `Esse ${operation} já tinha sido desfeito.`
      : `Pronto. Desfiz o ${operation}. A dívida voltou pra ${formatBRL(res.obligationBalance)}.`,
  };
}
