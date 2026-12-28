import type { Purchase } from '@/lib/domain/purchases';
import type { PurchaseSuggestions } from '@/components/app/purchase-form';

/** Nomes já usados, para completar enquanto digita. Nada vem preenchido: cada pedido pode ser de outro país. */
export function purchaseSuggestions(purchases: Purchase[]): PurchaseSuggestions {
  const unique = (values: Array<string | null>) => [...new Set(values.filter((v): v is string => !!v))].slice(0, 20);
  return {
    origins: unique(purchases.map((p) => p.origin)),
    methods: unique(purchases.map((p) => p.shippingMethod)),
    payers: unique(purchases.flatMap((p) => p.items.flatMap((i) => i.payers.map((x) => x.name)))),
  };
}
