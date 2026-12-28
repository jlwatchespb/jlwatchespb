import type { Purchase } from '@/lib/domain/purchases';
import type { PurchaseSuggestions } from '@/components/app/purchase-form';

/** Preenche o novo pedido com o que se repete nos anteriores (a cotação não: ela é a do dia). */
export function purchaseSuggestions(purchases: Purchase[]): PurchaseSuggestions {
  const unique = (values: Array<string | null>) => [...new Set(values.filter((v): v is string => !!v))].slice(0, 20);
  const last = purchases.at(0);
  return {
    origins: unique(purchases.map((p) => p.origin)),
    methods: unique(purchases.map((p) => p.shippingMethod)),
    payers: unique(purchases.flatMap((p) => p.items.flatMap((i) => i.payers.map((x) => x.name)))),
    origin: last?.origin ?? '', method: last?.shippingMethod ?? '', line: last?.items.at(-1) ? pickFees(last.items.at(-1)!) : null,
  };
}

const pickFees = ({ servicePercent, serviceYen, freightYen, importTax }: Purchase['items'][number]) => ({ servicePercent, serviceYen, freightYen, importTax });
