'use client';

import type { ReactNode } from 'react';
import { RecordTabs } from '@/components/ui/record-tabs';
import { useDialog } from '@/components/ui/responsive-dialog';
import { FinancePanel } from './finance-panel';
import { ActiveOnly } from './purchase-tabs';

/** Ficha da venda ou troca. O que é registrado na aba Financeiro fica vinculado a ela. */
export function DealTabs({ id, general }: { id: string; general: ReactNode }) {
  const { refresh } = useDialog();
  return (
    <RecordTabs
      sections={[
        { label: 'Geral', content: general },
        {
          label: 'Financeiro',
          content: (
            <ActiveOnly>
              <FinancePanel deal={id} onChanged={refresh} />
            </ActiveOnly>
          ),
        },
      ]}
    />
  );
}
