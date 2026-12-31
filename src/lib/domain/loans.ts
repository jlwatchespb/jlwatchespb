// src/lib/domain/loans.ts
// Conversão de contratos para testes de compatibilidade com o histórico anterior.
import { toReais } from '@/lib/finance/money';
import type { LoanPlan, LoanPlanInput } from '@/lib/domain/loan-plan';

export { planLoan, todayISO } from '@/lib/domain/loan-plan';
export type { LoanPlan } from '@/lib/domain/loan-plan';

export interface CreateLoanInput extends LoanPlanInput {
  customerId: string;
  source: 'manual';
}

export function buildLoanPayload(input: CreateLoanInput, plan: Extract<LoanPlan, { ok: true }>) {
  const { terms, schedule } = plan;
  return {
    customer_id: input.customerId,
    principal_amount: toReais(terms.principalCents),
    interest_type: terms.interestType,
    interest_rate: terms.interestRate,
    interest_amount: toReais(terms.interestCents),
    total_amount: toReais(terms.totalCents),
    installments_count: terms.installmentsCount,
    start_date: plan.startDate,
    payment_method: input.paymentMethod ?? 'pix',
    notes: input.notes?.trim() || null,
    source: input.source,
    idempotency_key: input.idempotencyKey || null,
    installments: schedule.map((s) => ({ installment_number: s.number, original_value: toReais(s.amountCents), due_date: s.dueDate })),
  };
}
