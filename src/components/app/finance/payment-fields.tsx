'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { SelectField } from '@/components/ui/form';
import { type FinanceOption, defaultId, choices, paymentCode } from '@/lib/domain/finance';

const PaymentOptions = createContext<FinanceOption[]>([]);

export function PaymentProvider({ options, children }: { options: FinanceOption[]; children: ReactNode }) {
  return <PaymentOptions.Provider value={options}>{children}</PaymentOptions.Provider>;
}

export function usePaymentFields() {
  const options = useContext(PaymentOptions);
  const [accountId, setAccount] = useState(() => defaultId(options, 'account'));
  const [methodId, setMethod] = useState(() => defaultId(options, 'method', 'pix'));
  const method = options.find((o) => o.id === methodId);
  const fields = (
    <div className="grid gap-3 sm:grid-cols-2">
      <SelectField label="Conta" required value={accountId} onChange={setAccount} options={choices(options, 'account')} />
      <SelectField
        label="Forma de pagamento"
        required
        value={methodId}
        onChange={setMethod}
        options={choices(options, 'method')}
      />
    </div>
  );
  return { fields, accountId, methodId, method: paymentCode(method), name: method?.name };
}
