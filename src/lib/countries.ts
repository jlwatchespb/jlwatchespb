// Países (código ISO) e código de discagem. O nome vem do próprio ambiente, em português.

const DIAL =
  'AD376 AE971 AF93 AG1 AI1 AL355 AM374 AO244 AR54 AS1 AT43 AU61 AW297 AZ994 BA387 BB1 BD880 BE32 BF226 BG359 BH973 BI257 BJ229 BM1 BN673 BO591 BR55 BS1 BT975 BW267 BY375 BZ501 ' +
  'CA1 CD243 CF236 CG242 CH41 CI225 CK682 CL56 CM237 CN86 CO57 CR506 CU53 CV238 CW599 CY357 CZ420 DE49 DJ253 DK45 DM1 DO1 DZ213 EC593 EE372 EG20 ER291 ES34 ET251 FI358 FJ679 FM691 FO298 FR33 ' +
  'GA241 GB44 GD1 GE995 GF594 GH233 GI350 GL299 GM220 GN224 GP590 GQ240 GR30 GT502 GU1 GW245 GY592 HK852 HN504 HR385 HT509 HU36 ID62 IE353 IL972 IN91 IQ964 IR98 IS354 IT39 JM1 JO962 JP81 ' +
  'KE254 KG996 KH855 KI686 KM269 KN1 KP850 KR82 KW965 KY1 KZ7 LA856 LB961 LC1 LI423 LK94 LR231 LS266 LT370 LU352 LV371 LY218 MA212 MC377 MD373 ME382 MG261 MH692 MK389 ML223 MM95 MN976 MO853 MQ596 MR222 MS1 MT356 MU230 MV960 MW265 MX52 MY60 MZ258 ' +
  'NA264 NC687 NE227 NG234 NI505 NL31 NO47 NP977 NR674 NZ64 OM968 PA507 PE51 PF689 PG675 PH63 PK92 PL48 PR1 PS970 PT351 PW680 PY595 QA974 RE262 RO40 RS381 RU7 RW250 SA966 SB677 SC248 SD249 SE46 SG65 SI386 SK421 SL232 SM378 SN221 SO252 SR597 SS211 ST239 SV503 SY963 SZ268 ' +
  'TC1 TD235 TG228 TH66 TJ992 TL670 TM993 TN216 TO676 TR90 TT1 TV688 TW886 TZ255 UA380 UG256 US1 UY598 UZ998 VA39 VC1 VE58 VG1 VI1 VN84 VU678 WS685 XK383 YE967 ZA27 ZM260 ZW263';

export interface Country {
  code: string;
  name: string;
  dial: string;
}

const names = new Intl.DisplayNames(['pt-BR'], { type: 'region' });

export const COUNTRIES: Country[] = DIAL.split(' ')
  .map((entry) => ({ code: entry.slice(0, 2), dial: entry.slice(2), name: names.of(entry.slice(0, 2)) ?? entry.slice(0, 2) }))
  // Brasil primeiro; o resto em ordem alfabética
  .sort((a, b) => Number(b.code === 'BR') - Number(a.code === 'BR') || a.name.localeCompare(b.name, 'pt-BR'));

export const findCountry = (code: string): Country | undefined => COUNTRIES.find((c) => c.code === code);

/** Bandeira em emoji; o Windows mostra a sigla do país no lugar. */
export const countryFlag = (code: string) => String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)));

/** Códigos divididos por vários países (ex.: +1) abrem no principal. */
const MAIN: Record<string, string> = { '1': 'US', '7': 'RU', '39': 'IT' };

/**
 * Telefone gravado → país + número. Número do Brasil é gravado sem código ("(83) 99999-9999");
 * de outro país, com ele ("+351 912 345 678").
 */
export function splitPhone(raw: string | null | undefined): { country: string; number: string } {
  const text = (raw ?? '').trim();
  if (!text.startsWith('+')) return { country: 'BR', number: text };
  const digits = text.slice(1).replace(/\D/g, '');
  const match = COUNTRIES.filter((c) => digits.startsWith(c.dial)).sort((a, b) => b.dial.length - a.dial.length)[0];
  if (!match) return { country: 'BR', number: text };
  // Tira o código contando dígitos: ele pode vir separado ou colado no número
  let seen = 0;
  let end = 1;
  while (seen < match.dial.length) if (/\d/.test(text[end++])) seen++;
  return { country: MAIN[match.dial] ?? match.code, number: text.slice(end).trim() };
}

export function joinPhone(country: string, number: string): string {
  const text = number.trim();
  if (!text || country === 'BR' || text.startsWith('+')) return text;
  return `+${findCountry(country)?.dial ?? ''} ${text}`;
}
