'use client';
// Telefone, endereço com busca de CEP e consulta pública: usados no cadastro de clientes e no de fornecedores.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MapPin, Phone, Search } from 'lucide-react';
import { maskCep, maskPhone, STATES } from '@/lib/brazil';
import { COUNTRIES, countryFlag, findCountry, splitPhone } from '@/lib/countries';
import type { AddressResult, City } from '@/lib/lookup';
import { Spinner } from '@/components/ui/button';
import { Field, SelectField, TextField, useInvalid } from '@/components/ui/form';
import { Select } from '@/components/ui/select';

const COUNTRY_OPTIONS = COUNTRIES.map((c) => ({ value: c.code, label: c.name }));
const PHONE_COUNTRIES = COUNTRIES.map((c) => ({ value: c.code, label: `${c.name} +${c.dial}` }));

export interface PhoneDraft {
  country: string;
  number: string;
}
export interface Status {
  text: string;
  tone?: 'warning' | 'busy';
}

export const phoneDraft = (raw: string | null | undefined): PhoneDraft => {
  const phone = splitPhone(raw);
  return phone.country === 'BR' ? { ...phone, number: maskPhone(phone.number) || phone.number } : phone;
};

/** Aplica a máscara só quando se digita no fim: corrigir no meio não joga o cursor para o final. */
export const masked = (mask: (v: string) => string) => (e: { target: HTMLInputElement }) =>
  e.target.selectionStart === e.target.value.length ? mask(e.target.value) : e.target.value;

export async function consult<T>(type: 'cep' | 'cnpj' | 'cidades', value: string): Promise<{ data: T } | { error: string }> {
  try {
    const res = await fetch(`/api/consulta/${type}/${value}`);
    const body = await res.json();
    return res.ok ? { data: body as T } : { error: body.error };
  } catch {
    return { error: 'Sem conexão. Preencha os dados à mão ou tente de novo.' };
  }
}

export interface AddressDraft {
  country: string;
  postal_code: string;
  street: string;
  street_number: string;
  complement: string;
  district: string;
  city: string;
  state: string;
  city_code: string;
}

/** `onChange` recebe só o que mudou; a busca de CEP responde depois, então quem usa junta com o valor mais recente. */
export function AddressFields({ value, onChange, cityRequired }: { value: AddressDraft; onChange: (values: Partial<AddressDraft>) => void; cityRequired?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [cities, setCities] = useState<{ state: string; list: City[] | null } | null>(null);
  const [search, setSearch] = useState<(Status & { cep: string }) | null>(null);
  const national = value.country === 'BR';
  const digitsOf = (cep: string) => cep.replace(/\D/g, '');
  // O aviso é do CEP que foi buscado: some quando ele muda
  const status = search?.cep === digitsOf(value.postal_code) ? search : null;
  const set = (key: keyof AddressDraft) => (e: { target: { value: string } }) => onChange({ [key]: e.target.value });

  // Cidades do estado escolhido
  const cityState = national ? value.state : '';
  useEffect(() => {
    if (!cityState) return;
    let live = true;
    void consult<City[]>('cidades', cityState).then((res) => {
      if (live) setCities({ state: cityState, list: 'data' in res && res.data.length ? res.data : null });
    });
    return () => {
      live = false;
    };
  }, [cityState]);
  const loadedCities = cities?.state === cityState ? cities : null;

  const searchCep = async (raw: string) => {
    const cep = digitsOf(raw);
    if (cep.length !== 8) return setSearch({ cep, text: 'Digite os 8 números do CEP.', tone: 'warning' });
    setSearch({ cep, text: 'Buscando endereço…', tone: 'busy' });
    const res = await consult<AddressResult>('cep', cep);
    // O CEP pode ter mudado enquanto a resposta não chegava
    if (digitsOf(root.current?.querySelector<HTMLInputElement>('[name=postal_code]')?.value ?? '') !== cep) return;
    if ('error' in res) return setSearch({ cep, text: res.error, tone: 'warning' });
    const { street, district, ...place } = res.data;
    // CEP único da cidade não traz rua nem bairro: mantém o que foi digitado
    onChange({ ...place, ...(street ? { street } : {}), ...(district ? { district } : {}) });
    setSearch({ cep, text: street ? 'Endereço preenchido.' : 'Cidade preenchida. Complete a rua e o bairro.' });
  };
  const changeCep = (next: string) => {
    onChange({ postal_code: next });
    const digits = digitsOf(next);
    if (national && digits.length === 8 && digits !== digitsOf(value.postal_code)) void searchCep(next);
  };

  return (
    <div ref={root} className="space-y-4">
      <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <SelectField
          label="País"
          value={value.country}
          onChange={(country) => {
            onChange({ country, postal_code: '', state: '', city: '', city_code: '' });
          }}
          options={COUNTRY_OPTIONS}
        />
        <TextField
          label={national ? 'CEP' : 'Código postal'}
          name="postal_code"
          inputMode={national ? 'numeric' : undefined}
          value={value.postal_code}
          onChange={(e) => changeCep(national ? masked(maskCep)(e) : e.target.value)}
          onBlur={() => national && onChange({ postal_code: maskCep(value.postal_code) })}
          maxLength={20}
          autoComplete="off"
          placeholder={national ? '00000-000' : undefined}
          hint={<StatusText status={status} />}
          action={
            national ? (
              <IconButton label="Buscar CEP" busy={status?.tone === 'busy'} onClick={() => void searchCep(value.postal_code)}>
                <Search className="size-5" aria-hidden />
              </IconButton>
            ) : undefined
          }
        />
        <div className="sm:col-span-2">
          <TextField label="Endereço completo" icon={<MapPin />} value={value.street} onChange={set('street')} maxLength={300} autoComplete="off" placeholder="Rua, avenida…" />
        </div>
        <TextField label="Número" value={value.street_number} onChange={set('street_number')} maxLength={20} autoComplete="off" placeholder="123" />
      </div>
      <div className="grid grid-cols-2 items-start gap-4 lg:grid-cols-4">
        {national ? (
          <SelectField
            label="Estado"
            required={cityRequired}
            value={value.state}
            onChange={(state) => onChange({ state, city: '', city_code: '' })}
            options={[{ value: '', label: 'Selecione…' }, ...STATES.map((s) => ({ value: s.code, label: s.name }))]}
          />
        ) : (
          <TextField label="Estado / região" value={value.state} onChange={set('state')} maxLength={60} autoComplete="off" />
        )}
        {national && !(loadedCities && !loadedCities.list) ? (
          <SelectField
            label="Cidade"
            required={cityRequired}
            disabled={!value.state}
            value={value.city}
            onChange={(city) => onChange({ city, city_code: loadedCities?.list?.find((c) => c.name === city)?.code ?? '' })}
            options={[
              { value: '', label: !value.state ? 'Selecione o estado' : loadedCities ? 'Selecione…' : 'Carregando…' },
              ...(value.city && !loadedCities?.list?.some((c) => c.name === value.city) ? [{ value: value.city, label: value.city }] : []),
              ...(loadedCities?.list ?? []).map((c) => ({ value: c.name, label: c.name })),
            ]}
          />
        ) : (
          <TextField label="Cidade" required={cityRequired} value={value.city} onChange={(e) => onChange({ city: e.target.value, city_code: '' })} maxLength={100} autoComplete="off" />
        )}
        <TextField label="Bairro" value={value.district} onChange={set('district')} maxLength={100} autoComplete="off" placeholder="Bairro…" />
        <TextField label="Complemento" value={value.complement} onChange={set('complement')} maxLength={100} autoComplete="off" placeholder="Ap, bloco…" />
      </div>
    </div>
  );
}

export function FormCard({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-white/10 bg-white/3 p-4 sm:p-5 ${className}`}>{children}</div>;
}

export function CardTitle({ icon, text, children }: { icon: ReactNode; text?: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-white [&>svg]:size-5 [&>svg]:shrink-0">
        {icon}
        {children}
      </h2>
      {text ? <p className="mt-1 text-sm text-slate-400">{text}</p> : null}
    </div>
  );
}

export function StatusText({ status }: { status: Status | null }) {
  return (
    <span role="status" className={status?.tone === 'warning' ? 'text-amber-200' : 'text-slate-400'}>
      {status?.text}
    </span>
  );
}

export function IconButton({ label, busy, onClick, children }: { label: string; busy: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} data-tip={label} disabled={busy} onClick={onClick} className="grid size-11 place-items-center rounded-lg text-slate-300 hover:bg-white/8 hover:text-white">
      {busy ? <Spinner /> : children}
    </button>
  );
}

/** Código do país + número. A lista mostra os nomes; fechada, aparece só a bandeira e o código. */
export function PhoneField({ id, label, value, onChange, required }: { id: string; label: string; value: PhoneDraft; onChange: (value: PhoneDraft) => void; required?: boolean }) {
  const national = value.country === 'BR';
  const check = useInvalid(value.number);
  return (
    <Field id={id} label={label} icon={<Phone />} error={check.message} required={required}>
      <div className={`flex h-12 rounded-xl border bg-slate-900/80 focus-within:border-emerald-400 ${check.message ? 'border-rose-400' : 'border-white/10'}`}>
        <Select
          label={`Código do país: ${label}`}
          value={value.country}
          options={PHONE_COUNTRIES}
          onChange={(country) => onChange({ country, number: country === 'BR' ? maskPhone(value.number) : value.number })}
          display={
            <span>
              {countryFlag(value.country)} +{findCountry(value.country)?.dial}
            </span>
          }
          wrapperClass="shrink-0"
          className="h-full rounded-l-xl border-r border-white/10 pl-3 pr-2 text-base text-white hover:bg-white/5"
          popoverClass="w-80"
        />
        <input
          id={id}
          type="tel"
          inputMode="tel"
          autoComplete="off"
          required={required}
          maxLength={24}
          value={value.number}
          onChange={(e) => onChange({ ...value, number: national ? masked(maskPhone)(e) : e.target.value })}
          onBlur={() => national && value.number && onChange({ ...value, number: maskPhone(value.number) })}
          onInvalid={check.onInvalid}
          aria-invalid={check.message ? true : undefined}
          aria-describedby={check.message ? `${id}-error` : undefined}
          placeholder={national ? '(83) 99999-9999' : undefined}
          className="min-w-0 flex-1 rounded-r-xl bg-transparent px-4 text-base text-white placeholder-slate-500"
        />
      </div>
    </Field>
  );
}
