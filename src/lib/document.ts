// CPF e CNPJ: leitura, máscara e dígitos verificadores.
// Desde julho de 2026 a Receita emite CNPJ com letras: as 12 primeiras posições podem ser A-Z ou 0-9
// e o cálculo dos dígitos usa o código ASCII menos 48 (para números dá o mesmo resultado de antes).

export type PersonType = 'fisica' | 'juridica';

/** Só os caracteres que contam: "11.222.333/0001-81" → "11222333000181". */
export const cleanCpf = (raw: string) => raw.replace(/\D/g, '').slice(0, 11);
export const cleanCnpj = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 14);

/** Máscaras que acompanham a digitação; o separador só entra quando existe o próximo caractere. */
export function maskCpf(raw: string): string {
  const [, a, b, c, d] = /^(.{0,3})(.{0,3})(.{0,3})(.{0,2})$/.exec(cleanCpf(raw))!;
  return a + (b && `.${b}`) + (c && `.${c}`) + (d && `-${d}`);
}
export function maskCnpj(raw: string): string {
  const [, a, b, c, d, e] = /^(.{0,2})(.{0,3})(.{0,3})(.{0,4})(.{0,2})$/.exec(cleanCnpj(raw))!;
  return a + (b && `.${b}`) + (c && `.${c}`) + (d && `/${d}`) + (e && `-${e}`);
}

function checkDigits(value: string, size: number, maxWeight: number): boolean {
  if (/^(.)\1*$/.test(value)) return false;
  for (let length = size; length < size + 2; length++) {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += (value.charCodeAt(i) - 48) * (((length - 1 - i) % (maxWeight - 1)) + 2);
    const rest = sum % 11;
    if (Number(value[length]) !== (rest < 2 ? 0 : 11 - rest)) return false;
  }
  return true;
}

export function isValidCpf(raw: string): boolean {
  const value = raw.replace(/\D/g, '');
  return /^\d{11}$/.test(value) && checkDigits(value, 9, 11);
}
export function isValidCnpj(raw: string): boolean {
  const value = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return /^[A-Z0-9]{12}\d{2}$/.test(value) && checkDigits(value, 12, 9);
}

/** Tem o tamanho de um CPF ou CNPJ (sem conferir os dígitos): cadastro antigo continua valendo. */
export function hasDocumentLength(raw: string | null | undefined): boolean {
  return !!raw && (/^[\d.-]+$/.test(raw) ? [11, 14].includes(raw.replace(/\D/g, '').length) : /^[A-Z0-9]{12}\d{2}$/.test(raw.toUpperCase().replace(/[./-]/g, '')));
}
