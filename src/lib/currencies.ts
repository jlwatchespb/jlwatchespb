// Moedas e países das compras. O país sugere a moeda; qualquer outro país pode ser digitado.

export interface Currency {
  code: string;
  /** Usado em "Quanto vale 1 …". */
  name: string;
  symbol: string;
  /** Sem centavos no uso comum. */
  whole?: boolean;
  /** 1 unidade vale bem menos que 1 real: cotação ≥ 1 é erro de digitação. */
  weak?: boolean;
}

export const CURRENCIES: Currency[] = [
  { code: 'BRL', name: 'real', symbol: 'R$' },
  { code: 'USD', name: 'dólar americano', symbol: 'US$' },
  { code: 'EUR', name: 'euro', symbol: '€' },
  { code: 'JPY', name: 'iene', symbol: '¥', whole: true, weak: true },
  { code: 'CNY', name: 'yuan chinês', symbol: 'CN¥' },
  { code: 'GBP', name: 'libra esterlina', symbol: '£' },
  { code: 'CHF', name: 'franco suíço', symbol: 'CHF' },
  { code: 'HKD', name: 'dólar de Hong Kong', symbol: 'HK$' },
  { code: 'PYG', name: 'guarani', symbol: '₲', whole: true, weak: true },
  { code: 'ARS', name: 'peso argentino', symbol: 'ARS', weak: true },
  { code: 'UYU', name: 'peso uruguaio', symbol: 'UYU' },
  { code: 'CLP', name: 'peso chileno', symbol: 'CLP', whole: true, weak: true },
  { code: 'COP', name: 'peso colombiano', symbol: 'COP', weak: true },
  { code: 'PEN', name: 'sol peruano', symbol: 'S/' },
  { code: 'MXN', name: 'peso mexicano', symbol: 'MX$' },
  { code: 'CAD', name: 'dólar canadense', symbol: 'CA$' },
  { code: 'AUD', name: 'dólar australiano', symbol: 'A$' },
  { code: 'NZD', name: 'dólar neozelandês', symbol: 'NZ$' },
  { code: 'KRW', name: 'won sul-coreano', symbol: '₩', whole: true, weak: true },
  { code: 'TWD', name: 'dólar taiwanês', symbol: 'NT$' },
  { code: 'SGD', name: 'dólar de Singapura', symbol: 'S$' },
  { code: 'MYR', name: 'ringgit malaio', symbol: 'RM' },
  { code: 'THB', name: 'baht tailandês', symbol: '฿' },
  { code: 'VND', name: 'dong vietnamita', symbol: '₫', whole: true, weak: true },
  { code: 'IDR', name: 'rupia indonésia', symbol: 'Rp', weak: true },
  { code: 'PHP', name: 'peso filipino', symbol: '₱' },
  { code: 'INR', name: 'rupia indiana', symbol: '₹' },
  { code: 'AED', name: 'dirham dos Emirados', symbol: 'AED' },
  { code: 'SAR', name: 'rial saudita', symbol: 'SAR' },
  { code: 'ILS', name: 'shekel israelense', symbol: '₪' },
  { code: 'TRY', name: 'lira turca', symbol: '₺' },
  { code: 'ZAR', name: 'rand sul-africano', symbol: 'ZAR' },
  { code: 'SEK', name: 'coroa sueca', symbol: 'SEK' },
  { code: 'NOK', name: 'coroa norueguesa', symbol: 'NOK' },
  { code: 'DKK', name: 'coroa dinamarquesa', symbol: 'DKK' },
  { code: 'PLN', name: 'zloty polonês', symbol: 'zł' },
  { code: 'CZK', name: 'coroa tcheca', symbol: 'Kč' },
];

export const findCurrency = (code: string): Currency | undefined => CURRENCIES.find((c) => c.code === code);

const COUNTRY_CURRENCY: Record<string, string> = {
  Brasil: 'BRL', 'Estados Unidos': 'USD', China: 'CNY', Japão: 'JPY', Suíça: 'CHF', 'Hong Kong': 'HKD', Paraguai: 'PYG', 'Reino Unido': 'GBP',
  Alemanha: 'EUR', França: 'EUR', Itália: 'EUR', Espanha: 'EUR', Portugal: 'EUR', Holanda: 'EUR', Bélgica: 'EUR', Áustria: 'EUR', Irlanda: 'EUR', Grécia: 'EUR', Finlândia: 'EUR',
  Argentina: 'ARS', Uruguai: 'UYU', Chile: 'CLP', Colômbia: 'COP', Peru: 'PEN', México: 'MXN', Equador: 'USD', Panamá: 'USD', Canadá: 'CAD', Austrália: 'AUD', 'Nova Zelândia': 'NZD',
  'Coreia do Sul': 'KRW', Taiwan: 'TWD', Singapura: 'SGD', Malásia: 'MYR', Tailândia: 'THB', Vietnã: 'VND', Indonésia: 'IDR', Filipinas: 'PHP', Índia: 'INR',
  'Emirados Árabes Unidos': 'AED', 'Arábia Saudita': 'SAR', Israel: 'ILS', Turquia: 'TRY', 'África do Sul': 'ZAR',
  Suécia: 'SEK', Noruega: 'NOK', Dinamarca: 'DKK', Polônia: 'PLN', 'República Tcheca': 'CZK',
};

export const COUNTRIES = Object.keys(COUNTRY_CURRENCY).sort((a, b) => a.localeCompare(b, 'pt-BR'));

const plain = (v: string) => v.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Moeda do país digitado ("japao" também vale); undefined quando não está na lista. */
export const currencyOfCountry = (country: string): string | undefined =>
  Object.entries(COUNTRY_CURRENCY).find(([name]) => plain(name) === plain(country))?.[1];

/** "¥ 24.035", "US$ 120", "US$ 120,50". */
export function formatCurrency(value: number, code: string): string {
  const digits = Number.isInteger(value) ? 0 : 2;
  return `${findCurrency(code)?.symbol ?? code} ${value.toLocaleString('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: 2 })}`;
}
