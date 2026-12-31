'use client';

import type { ReactNode } from 'react';
import { RecordTabs, useRecordSection } from '@/components/ui/record-tabs';
import { FinancePanel } from './finance-panel';
import { Documents } from './documents';

export function ActiveOnly({ children }: { children: ReactNode }) {
  const { active } = useRecordSection();
  return active ? children : null;
}

/** Anexos e Financeiro só existem depois que o pedido foi salvo (`id`). */
export function PurchaseTabs({
  id,
  general,
  goods,
  dirty = false,
  active,
  onChange,
}: {
  id?: string;
  general: ReactNode;
  goods: ReactNode;
  dirty?: boolean;
  active?: number;
  onChange?: (index: number) => void;
}) {
  return (
    <RecordTabs
      active={active}
      onChange={onChange}
      sections={[
        { label: 'Geral', content: general },
        { label: 'Mercadorias', content: goods },
        ...(id
          ? [
              {
                label: 'Anexos',
                content: (
                  <ActiveOnly>
                    <Documents parent={{ purchase_id: id }} />
                  </ActiveOnly>
                ),
              },
              {
                label: 'Financeiro',
                content: (
                  <ActiveOnly>
                    <FinancePanel purchase={id} dirty={dirty} />
                  </ActiveOnly>
                ),
              },
            ]
          : []),
      ]}
    />
  );
}
