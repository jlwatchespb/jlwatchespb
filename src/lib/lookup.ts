// Consultas públicas de CEP, CNPJ e cidades (rodam no servidor, pela rota /api/consulta).
// Cada consulta tem um segundo serviço para quando o primeiro está fora do ar.
import { maskCep, maskPhone } from '@/lib/brazil';

export interface AddressResult {
  postal_code: string;
  street: string;
  district: string;
  city: string;
  state: string;
  city_code: string;
}
export interface CompanyResult extends AddressResult {
  name: string;
  trade_name: string;
  email: string;
  phone: string;
  street_number: string;
  complement: string;
  state_registration: string;
  /** Situação na Receita: "ATIVA", "BAIXADA"… */
  situation: string;
}
export interface City {
  code: string;
  name: string;
}

type Json = Record<string, unknown>;
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const list = (v: unknown) => (Array.isArray(v) ? (v as Json[]) : []);
const object = (v: unknown) => (v && typeof v === 'object' ? (v as Json) : {});

const MINOR = new Set(['da', 'de', 'do', 'das', 'dos', 'e']);
/** A Receita devolve o endereço em maiúsculas. */
const titleCase = (v: string) =>
  v.toLocaleLowerCase('pt-BR').split(/\s+/).map((w, i) => (i && MINOR.has(w) ? w : w.charAt(0).toLocaleUpperCase('pt-BR') + w.slice(1))).join(' ');

/** null = o serviço respondeu que não existe; exceção = serviço fora do ar. */
async function getJson(url: string, revalidate?: number): Promise<unknown> {
  const res = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(6000),
    ...(revalidate ? { next: { revalidate } } : { cache: 'no-store' as const }),
  });
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * O segundo serviço só entra se o primeiro cair. "Não existe" é resposta: o reserva de CEP
 * devolve um endereço qualquer para CEP inexistente.
 */
async function withBackup<T>(main: () => Promise<T>, backup: () => Promise<T>): Promise<T> {
  try {
    return await main();
  } catch {
    return backup();
  }
}

export async function fetchCities(state: string): Promise<City[]> {
  const month = 60 * 60 * 24 * 30;
  return withBackup<City[]>(
    async () => list(await getJson(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${state}/municipios?orderBy=nome`, month)).map((c) => ({ code: text(c.id), name: text(c.nome) })),
    async () => list(await getJson(`https://brasilapi.com.br/api/ibge/municipios/v1/${state}`, month)).map((c) => ({ code: text(c.codigo_ibge), name: titleCase(text(c.nome)) }))
  );
}

/** Usa o nome do IBGE, o mesmo da lista de cidades do formulário. */
async function officialCity<T extends AddressResult>(address: T): Promise<T> {
  if (!address.state || !address.city_code) return address;
  const cities = await fetchCities(address.state).catch(() => []);
  const city = cities.find((c) => c.code === address.city_code);
  return city ? { ...address, city: city.name } : address;
}

export async function fetchCep(cep: string): Promise<AddressResult | null> {
  const found = await withBackup<AddressResult | null>(
    async () => {
      const r = object(await getJson(`https://viacep.com.br/ws/${cep}/json/`));
      if (!r.uf) return null;
      return { postal_code: maskCep(cep), street: text(r.logradouro), district: text(r.bairro), city: text(r.localidade), state: text(r.uf), city_code: text(r.ibge) };
    },
    async () => {
      const r = object(await getJson(`https://brasilapi.com.br/api/cep/v2/${cep}`));
      if (!r.state) return null;
      return { postal_code: maskCep(cep), street: text(r.street), district: text(r.neighborhood), city: text(r.city), state: text(r.state), city_code: text(object(r.ibge).city) };
    }
  );
  return found && officialCity(found);
}

function fromBrasilApi(r: Json): CompanyResult {
  return {
    name: text(r.razao_social),
    trade_name: text(r.nome_fantasia),
    email: text(r.email).toLowerCase(),
    phone: maskPhone(text(r.ddd_telefone_1)),
    postal_code: maskCep(text(r.cep)),
    street: titleCase([text(r.descricao_tipo_de_logradouro), text(r.logradouro)].filter(Boolean).join(' ')),
    street_number: text(r.numero),
    complement: titleCase(text(r.complemento)),
    district: titleCase(text(r.bairro)),
    city: titleCase(text(r.municipio)),
    state: text(r.uf),
    city_code: text(r.codigo_municipio_ibge),
    state_registration: '',
    situation: text(r.descricao_situacao_cadastral).toUpperCase(),
  };
}

function fromCnpjWs(r: Json): CompanyResult {
  const e = object(r.estabelecimento);
  const state = text(object(e.estado).sigla);
  const registration = list(e.inscricoes_estaduais).find((i) => i.ativo === true && object(i.estado).sigla === state);
  return {
    name: text(r.razao_social),
    trade_name: text(e.nome_fantasia),
    email: text(e.email).toLowerCase(),
    phone: maskPhone(text(e.ddd1) + text(e.telefone1)),
    postal_code: maskCep(text(e.cep)),
    street: titleCase([text(e.tipo_logradouro), text(e.logradouro)].filter(Boolean).join(' ')),
    street_number: text(e.numero),
    complement: titleCase(text(e.complemento)),
    district: titleCase(text(e.bairro)),
    city: text(object(e.cidade).nome),
    state,
    city_code: text(object(e.cidade).ibge_id),
    state_registration: text(registration?.inscricao_estadual),
    situation: text(e.situacao_cadastral).toUpperCase(),
  };
}

/** Junta os dois serviços: só o segundo informa inscrição estadual, e um completa o que falta no outro. */
export async function fetchCnpj(cnpj: string): Promise<CompanyResult | null> {
  const answers = await Promise.allSettled([
    getJson(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`).then((r) => (object(r).razao_social ? fromBrasilApi(object(r)) : null)),
    getJson(`https://publica.cnpj.ws/cnpj/${cnpj}`).then((r) => (object(r).razao_social ? fromCnpjWs(object(r)) : null)),
  ]);
  if (answers.every((a) => a.status === 'rejected')) throw new Error('Nenhum serviço respondeu.');
  const [main, extra] = answers.flatMap((a) => (a.status === 'fulfilled' && a.value ? [a.value] : []));
  if (!main) return null;
  const merged = { ...main };
  if (extra) for (const key of Object.keys(main) as Array<keyof CompanyResult>) merged[key] ||= extra[key];
  return officialCity(merged);
}
