'use client';
// Cadastro/edição completa de cliente (pessoa física ou jurídica), com busca de CEP e de CNPJ.
// Cadastro novo exige documento e, para empresa, cidade; um cadastro antigo incompleto pode ser editado como está.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Building2, Camera, FileText, IdCard, Mail, MapPin, Phone, Plus, Search, Trash2, UserRound } from 'lucide-react';
import { useRecordSection } from '@/components/ui/record-tabs';
import { useDialog, DialogFooter } from '@/components/ui/responsive-dialog';
import { saveCustomerAction } from '@/app/actions/customers';
import { REGISTRATION_INDICATORS, type CustomerRecord } from '@/lib/domain/customers';
import { maskCep, maskPhone, STATES } from '@/lib/brazil';
import { COUNTRIES, countryFlag, findCountry, joinPhone, splitPhone } from '@/lib/countries';
import { cleanCnpj, cleanCpf, isValidCnpj, isValidCpf, maskCnpj, maskCpf, type PersonType } from '@/lib/document';
import type { AddressResult, City, CompanyResult } from '@/lib/lookup';
import { shrinkImage } from '@/lib/shrink-image';
import { createClient } from '@/lib/supabase/client';
import { Alert } from '@/components/ui/layout';
import { Button, ButtonLink, Spinner } from '@/components/ui/button';
import { Field, SelectField, TextAreaField, TextField, useInvalid } from '@/components/ui/form';
import { Select } from '@/components/ui/select';

const PHOTO_BUCKET = 'item-photos';
const COUNTRY_OPTIONS = COUNTRIES.map((c) => ({ value: c.code, label: c.name }));
const PHONE_COUNTRIES = COUNTRIES.map((c) => ({ value: c.code, label: `${c.name} +${c.dial}` }));

interface PhoneDraft {
  country: string;
  number: string;
}
interface Status {
  text: string;
  tone?: 'warning' | 'busy';
}

const phoneDraft = (raw: string | null | undefined): PhoneDraft => {
  const phone = splitPhone(raw);
  return phone.country === 'BR' ? { ...phone, number: maskPhone(phone.number) || phone.number } : phone;
};

/** Aplica a máscara só quando se digita no fim: corrigir no meio não joga o cursor para o final. */
const masked = (mask: (v: string) => string) => (e: { target: HTMLInputElement }) =>
  e.target.selectionStart === e.target.value.length ? mask(e.target.value) : e.target.value;

async function consult<T>(type: 'cep' | 'cnpj' | 'cidades', value: string): Promise<{ data: T } | { error: string }> {
  try {
    const res = await fetch(`/api/consulta/${type}/${value}`);
    const body = await res.json();
    return res.ok ? { data: body as T } : { error: body.error };
  } catch {
    return { error: 'Sem conexão. Preencha os dados à mão ou tente de novo.' };
  }
}

export function CustomerForm({
  initial = {},
  photoUrl = null,
  returnTo,
  confirmProvisional,
}: {
  initial?: Partial<CustomerRecord>;
  photoUrl?: string | null;
  returnTo?: string;
  confirmProvisional?: boolean;
}) {
  const dialog = useDialog();
  const { active } = useRecordSection();
  const [f, setF] = useState({
    person_type: (initial.person_type ?? 'fisica') as PersonType,
    is_active: initial.is_active ?? true,
    name: initial.name ?? '',
    trade_name: initial.trade_name ?? '',
    document: initial.document ?? '',
    email: initial.email ?? '',
    country: initial.country ?? 'BR',
    postal_code: initial.postal_code ?? '',
    // Cadastro antigo só tem o endereço em uma linha
    street: initial.street ?? initial.address ?? '',
    street_number: initial.street_number ?? '',
    complement: initial.complement ?? '',
    district: initial.district ?? '',
    city: initial.city ?? '',
    state: initial.state ?? '',
    city_code: initial.city_code ?? '',
    state_registration_indicator: initial.state_registration_indicator ?? '',
    state_registration: initial.state_registration ?? '',
    municipal_registration: initial.municipal_registration ?? '',
    notes: initial.notes ?? '',
  });
  const [phone, setPhone] = useState(() => phoneDraft(initial.phone));
  const [extras, setExtras] = useState(() => (initial.extra_phones ?? []).map((p, key) => ({ key, phone: phoneDraft(p.phone), contact: p.contact ?? '' })));
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState(photoUrl);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [cities, setCities] = useState<{ state: string; list: City[] | null } | null>(null);
  const [cepStatus, setCepStatus] = useState<Status | null>(null);
  const [cnpjStatus, setCnpjStatus] = useState<Status | null>(null);
  const [checkDocument, setCheckDocument] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<{ id: string; name: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  type Form = typeof f;
  const patch = (values: Partial<Form>) => setF((current) => ({ ...current, ...values }));
  const set = (key: keyof Form) => (e: { target: { value: string } }) => patch({ [key]: e.target.value });

  const company = f.person_type === 'juridica';
  const national = f.country === 'BR';
  const complete = !initial.id || !!confirmProvisional;
  const needsDocument = national && (complete || !!initial.document);
  const needsCity = national && company && (complete || !!initial.city);

  const cleanDocument = company ? cleanCnpj(f.document) : cleanCpf(f.document);
  const documentName = company ? 'CNPJ' : 'CPF';
  const documentError =
    !national || !f.document || f.document === initial.document
      ? null
      : cleanDocument.length < (company ? 14 : 11)
        ? `${documentName} incompleto.`
        : (company ? isValidCnpj : isValidCpf)(f.document)
          ? null
          : `${documentName} inválido. Confira os números.`;

  // Cidades do estado escolhido
  const cityState = national ? f.state : '';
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

  useEffect(
    () => () => {
      if (preview?.startsWith('blob:')) URL.revokeObjectURL(preview);
    },
    [preview]
  );
  useEffect(() => {
    if (error) alertRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);

  const searchCep = async (raw: string) => {
    const cep = raw.replace(/\D/g, '');
    if (cep.length !== 8) return setCepStatus({ text: 'Digite os 8 números do CEP.', tone: 'warning' });
    setCepStatus({ text: 'Buscando endereço…', tone: 'busy' });
    const res = await consult<AddressResult>('cep', cep);
    // O CEP pode ter mudado enquanto a resposta não chegava
    if (formRef.current?.querySelector<HTMLInputElement>('[name=postal_code]')?.value.replace(/\D/g, '') !== cep) return;
    if ('error' in res) return setCepStatus({ text: res.error, tone: 'warning' });
    const { street, district, ...place } = res.data;
    // CEP único da cidade não traz rua nem bairro: mantém o que foi digitado
    setF((c) => ({ ...c, ...place, street: street || c.street, district: district || c.district }));
    setCepStatus({ text: street ? 'Endereço preenchido.' : 'Cidade preenchida. Complete a rua e o bairro.' });
  };

  const searchCnpj = async (raw: string) => {
    const cnpj = cleanCnpj(raw);
    if (!isValidCnpj(cnpj)) return setCheckDocument(true);
    setCnpjStatus({ text: 'Buscando empresa…', tone: 'busy' });
    const res = await consult<CompanyResult>('cnpj', cnpj);
    if (cleanCnpj(formRef.current?.querySelector<HTMLInputElement>('[name=document]')?.value ?? '') !== cnpj) return;
    if ('error' in res) return setCnpjStatus({ text: res.error, tone: 'warning' });
    const { situation, phone: found, email, ...data } = res.data;
    // O que a Receita não informa não apaga o que já foi digitado; contato digitado sempre fica
    const filled = Object.fromEntries(Object.entries(data).filter(([, value]) => value));
    setF((c) => ({ ...c, ...filled, email: c.email || email }));
    setPhone((c) => (c.number || !found ? c : phoneDraft(found)));
    setCepStatus(null);
    setCnpjStatus(situation && situation !== 'ATIVA' ? { text: `Dados preenchidos. Situação na Receita: ${situation.toLowerCase()}.`, tone: 'warning' } : { text: 'Dados preenchidos.' });
  };

  const changeDocument = (value: string) => {
    patch({ document: value });
    setCheckDocument(false);
    setCnpjStatus(null);
    if (company && national && !f.name.trim() && isValidCnpj(value) && cleanCnpj(value) !== cleanCnpj(f.document)) void searchCnpj(value);
  };
  const changeCep = (value: string) => {
    patch({ postal_code: value });
    setCepStatus(null);
    const digits = value.replace(/\D/g, '');
    if (national && digits.length === 8 && digits !== f.postal_code.replace(/\D/g, '')) void searchCep(value);
  };

  /** Caminho da foto nova; null = o envio falhou. */
  const uploadPhoto = async (file: File): Promise<string | null> => {
    try {
      const path = `clientes/${crypto.randomUUID()}.jpg`;
      const { error: uploadError } = await createClient()
        .storage.from(PHOTO_BUCKET)
        .upload(path, await shrinkImage(file, 512), { contentType: 'image/jpeg', upsert: false });
      return uploadError ? null : path;
    } catch {
      return null;
    }
  };
  const removeStoredPhoto = async (path: string) => {
    // Sobra de arquivo não atrapalha o cadastro
    await createClient().storage.from(PHOTO_BUCKET).remove([path]).catch(() => null);
  };

  const submit = async (allowDuplicate = false) => {
    if (saving) return;
    setError(null);
    setDuplicate(null);
    if (documentError) {
      setCheckDocument(true);
      formRef.current?.querySelector<HTMLInputElement>('[name=document]')?.focus();
      return;
    }
    setSaving(true);
    const uploaded = photo ? await uploadPhoto(photo) : null;
    if (photo && !uploaded) {
      setSaving(false);
      setError('Não consegui enviar a foto. Tente de novo ou remova a foto para salvar.');
      return;
    }
    const oldPhoto = initial.photo_path ?? null;
    const photo_path = uploaded ?? (photoRemoved ? null : oldPhoto);
    const res = await saveCustomerAction(
      {
        ...f,
        photo_path,
        phone: joinPhone(phone.country, phone.number),
        extra_phones: extras.map((p) => ({ phone: joinPhone(p.phone.country, p.phone.number), contact: p.contact })),
      },
      { customerId: initial.id, allowDuplicate, confirmProvisional }
    ).catch(() => ({ ok: false as const, error: 'Sem conexão. Tente novamente.', duplicate: undefined }));
    if (!res.ok) {
      if (uploaded) await removeStoredPhoto(uploaded);
      setSaving(false);
      setError(res.error);
      setDuplicate(res.duplicate ?? null);
      return;
    }
    if (oldPhoto && oldPhoto !== photo_path) await removeStoredPhoto(oldPhoto);
    const target = returnTo ? new URL(returnTo, location.origin) : null;
    target?.searchParams.set('cliente', res.customer.id);
    dialog.onSaved('Cliente salvo.', target ? target.pathname + target.search + target.hash : `/app/clientes/${res.customer.id}`);
  };

  const PersonIcon = company ? Building2 : UserRound;

  return (
    <form
      id="customer-form"
      ref={formRef}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(false);
      }}
    >
      <FormCard className="grid items-center gap-5 lg:grid-cols-[1.4fr_1fr_1fr]">
        <div className="flex min-w-0 items-center gap-4">
          <div className="relative size-20 shrink-0">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element -- foto local/assinada, sem otimização de imagem
              <img src={preview} alt="Foto do cliente" className="size-20 rounded-full border border-white/10 object-cover" />
            ) : (
              <div className="grid size-20 place-items-center rounded-full bg-white/8 text-slate-300">
                <PersonIcon className="size-8" aria-hidden />
              </div>
            )}
            <label className="absolute -bottom-2 -right-3 grid size-11 cursor-pointer place-items-center rounded-full border-4 border-[#161616] bg-white text-black hover:bg-slate-200 focus-within:outline-2 focus-within:outline-white">
              <Camera className="size-4" aria-hidden />
              <span className="sr-only">{preview ? 'Trocar foto' : 'Adicionar foto'}</span>
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setPhoto(file);
                  setPreview(URL.createObjectURL(file));
                }}
              />
            </label>
          </div>
          <div className="min-w-0 pl-1">
            <p className="truncate text-base font-semibold text-white">{f.name.trim() || 'Novo cliente'}</p>
            {preview ? (
              <button
                type="button"
                className="min-h-11 text-sm text-slate-400 underline underline-offset-4 hover:text-white"
                onClick={() => {
                  setPhoto(null);
                  setPreview(null);
                  setPhotoRemoved(true);
                }}
              >
                Remover foto
              </button>
            ) : (
              <p className="text-sm text-slate-400">Defina o perfil e complete os dados cadastrais.</p>
            )}
          </div>
        </div>
        <SelectField
          label="Status"
          value={f.is_active ? 'ativo' : 'inativo'}
          onChange={(value) => patch({ is_active: value === 'ativo' })}
          options={[
            { value: 'ativo', label: 'Ativo' },
            { value: 'inativo', label: 'Inativo' },
          ]}
          className={f.is_active ? '' : 'border-rose-400/50 text-rose-200'}
        />
        <SelectField
          label="Tipo de pessoa"
          required
          value={f.person_type}
          onChange={(value) => {
            patch({ person_type: value as PersonType, document: '' });
            setCheckDocument(false);
            setCnpjStatus(null);
          }}
          options={[
            { value: 'fisica', label: 'Pessoa Física' },
            { value: 'juridica', label: 'Pessoa Jurídica' },
          ]}
        />
      </FormCard>

      <FormCard className="space-y-4">
        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <TextField
            label={national ? documentName : 'Documento'}
            name="document"
            autoFocus={!initial.id}
            required={needsDocument}
            inputMode={national && !company ? 'numeric' : undefined}
            autoCapitalize="characters"
            value={f.document}
            onChange={(e) => changeDocument(national ? masked(company ? maskCnpj : maskCpf)(e) : e.target.value)}
            onBlur={() => {
              setCheckDocument(true);
              if (national && !documentError && f.document !== initial.document) patch({ document: (company ? maskCnpj : maskCpf)(f.document) });
            }}
            maxLength={30}
            autoComplete="off"
            placeholder={!national ? undefined : company ? '00.000.000/0000-00' : '000.000.000-00'}
            error={checkDocument ? documentError : null}
            hint={<StatusText status={cnpjStatus} />}
            action={
              company && national ? (
                <IconButton label="Buscar dados do CNPJ" busy={cnpjStatus?.tone === 'busy'} onClick={() => void searchCnpj(f.document)}>
                  <IdCard className="size-5" aria-hidden />
                </IconButton>
              ) : undefined
            }
          />
          <TextField label={company ? 'Razão social' : 'Nome completo'} name="name" required value={f.name} onChange={set('name')} maxLength={150} autoComplete="off" placeholder={company ? 'Empresa LTDA' : 'João da Silva'} />
          <div className="sm:col-span-2 lg:col-span-1">
            <TextField label={company ? 'Nome fantasia' : 'Apelido'} value={f.trade_name} onChange={set('trade_name')} maxLength={150} autoComplete="off" placeholder={company ? 'Nome comercial (opcional)' : 'Como é conhecido (opcional)'} />
          </div>
        </div>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <TextField label="E-mail" icon={<Mail />} type="email" value={f.email} onChange={set('email')} maxLength={160} autoComplete="off" placeholder="cliente@email.com" />
          <PhoneField id="customer-phone" label="Telefone (principal)" value={phone} onChange={setPhone} />
        </div>

        <hr className="border-white/10" />

        <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <SelectField
            label="País"
            value={f.country}
            onChange={(country) => {
              patch({ country, postal_code: '', state: '', city: '', city_code: '' });
              setCepStatus(null);
              setCnpjStatus(null);
            }}
            options={COUNTRY_OPTIONS}
          />
          <TextField
            label={national ? 'CEP' : 'Código postal'}
            name="postal_code"
            inputMode={national ? 'numeric' : undefined}
            value={f.postal_code}
            onChange={(e) => changeCep(national ? masked(maskCep)(e) : e.target.value)}
            onBlur={() => national && patch({ postal_code: maskCep(f.postal_code) })}
            maxLength={20}
            autoComplete="off"
            placeholder={national ? '00000-000' : undefined}
            hint={<StatusText status={cepStatus} />}
            action={
              national ? (
                <IconButton label="Buscar CEP" busy={cepStatus?.tone === 'busy'} onClick={() => void searchCep(f.postal_code)}>
                  <Search className="size-5" aria-hidden />
                </IconButton>
              ) : undefined
            }
          />
          <div className="sm:col-span-2">
            <TextField label="Endereço completo" icon={<MapPin />} value={f.street} onChange={set('street')} maxLength={300} autoComplete="off" placeholder="Rua, avenida…" />
          </div>
          <TextField label="Número" value={f.street_number} onChange={set('street_number')} maxLength={20} autoComplete="off" placeholder="123" />
        </div>
        <div className="grid grid-cols-2 items-start gap-4 lg:grid-cols-4">
          {national ? (
            <SelectField
              label="Estado"
              required={needsCity}
              value={f.state}
              onChange={(state) => patch({ state, city: '', city_code: '' })}
              options={[{ value: '', label: 'Selecione…' }, ...STATES.map((s) => ({ value: s.code, label: s.name }))]}
            />
          ) : (
            <TextField label="Estado / região" value={f.state} onChange={set('state')} maxLength={60} autoComplete="off" />
          )}
          {national && !(loadedCities && !loadedCities.list) ? (
            <SelectField
              label="Cidade"
              required={needsCity}
              disabled={!f.state}
              value={f.city}
              onChange={(city) => patch({ city, city_code: loadedCities?.list?.find((c) => c.name === city)?.code ?? '' })}
              options={[
                { value: '', label: !f.state ? 'Selecione o estado' : loadedCities ? 'Selecione…' : 'Carregando…' },
                ...(f.city && !loadedCities?.list?.some((c) => c.name === f.city) ? [{ value: f.city, label: f.city }] : []),
                ...(loadedCities?.list ?? []).map((c) => ({ value: c.name, label: c.name })),
              ]}
            />
          ) : (
            <TextField label="Cidade" required={needsCity} value={f.city} onChange={(e) => patch({ city: e.target.value, city_code: '' })} maxLength={100} autoComplete="off" />
          )}
          <TextField label="Bairro" value={f.district} onChange={set('district')} maxLength={100} autoComplete="off" placeholder="Bairro…" />
          <TextField label="Complemento" value={f.complement} onChange={set('complement')} maxLength={100} autoComplete="off" placeholder="Ap, bloco…" />
        </div>
      </FormCard>

      <FormCard>
        <div className="flex items-start justify-between gap-3">
          <CardTitle icon={<Phone />} text="Outros números de contato e quem costuma atender em cada um.">
            Telefones secundários
          </CardTitle>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            disabled={extras.length >= 10}
            onClick={() => setExtras([...extras, { key: Math.max(-1, ...extras.map((p) => p.key)) + 1, phone: { country: 'BR', number: '' }, contact: '' }])}
          >
            <Plus className="size-4" aria-hidden /> Telefone
          </Button>
        </div>
        {extras.length ? (
          <ul className="mt-4 space-y-4">
            {extras.map((extra, i) => {
              const update = (values: Partial<typeof extra>) => setExtras(extras.map((p) => (p.key === extra.key ? { ...p, ...values } : p)));
              return (
                <li key={extra.key} className="grid grid-cols-[1fr_auto] items-end gap-3 border-t border-white/10 pt-4 sm:grid-cols-[1fr_1fr_auto]">
                  <div className="col-span-2 sm:col-span-1">
                    <PhoneField id={`customer-phone-${extra.key}`} label={`Telefone ${i + 2}`} required value={extra.phone} onChange={(value) => update({ phone: value })} />
                  </div>
                  <TextField label="Quem atende" value={extra.contact} onChange={(e) => update({ contact: e.target.value })} maxLength={80} autoComplete="off" placeholder="Esposa, recepção…" />
                  <button
                    type="button"
                        aria-label={`Remover telefone ${i + 2}`}
                    onClick={() => setExtras(extras.filter((p) => p.key !== extra.key))}
                    className="grid h-12 w-11 place-items-center rounded-xl text-slate-400 hover:bg-white/5 hover:text-rose-300"
                  >
                    <Trash2 className="size-5" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-4 rounded-xl border border-dashed border-white/15 px-4 py-6 text-center text-sm text-slate-400">Nenhum telefone secundário cadastrado.</p>
        )}
      </FormCard>

      {national ? (
        <FormCard className="space-y-4">
          <CardTitle icon={<FileText />}>Dados fiscais</CardTitle>
          <SelectField
            label="Indicador de inscrição estadual"
            value={f.state_registration_indicator}
            onChange={(value) => patch({ state_registration_indicator: value })}
            options={[{ value: '', label: 'Não classificado' }, ...REGISTRATION_INDICATORS]}
            hint="Defina antes de emitir NF-e: é o que decide se a inscrição estadual vai na nota."
          />
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <TextField label="Inscrição estadual" required={f.state_registration_indicator === '1'} value={f.state_registration} onChange={set('state_registration')} maxLength={20} autoComplete="off" placeholder="123456789" />
            <TextField label="Inscrição municipal" value={f.municipal_registration} onChange={set('municipal_registration')} maxLength={20} autoComplete="off" placeholder="123456789" />
          </div>
          <TextField
            label="Código do município"
            inputMode="numeric"
            value={f.city_code}
            onChange={(e) => patch({ city_code: e.target.value.replace(/\D/g, '').slice(0, 7) })}
            autoComplete="off"
            placeholder="3550308"
            hint="Código do IBGE, preenchido ao escolher a cidade"
          />
        </FormCard>
      ) : null}

      <FormCard>
        <TextAreaField label="Observações" value={f.notes} onChange={set('notes')} maxLength={1000} hint="Opcional" />
      </FormCard>

      {error ? (
        <div ref={alertRef}>
          <Alert>
            {error}
            {duplicate ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <ButtonLink href={`/app/clientes/${duplicate.id}`} size="sm" variant="secondary">
                  Abrir {duplicate.name}
                </ButtonLink>
                <Button size="sm" variant="secondary" onClick={() => submit(true)}>
                  Cadastrar outro mesmo assim
                </Button>
              </div>
            ) : null}
          </Alert>
        </div>
      ) : null}

      {active && (
        <DialogFooter>
          <Button form="customer-form" type="submit" loading={saving}>
            {saving ? 'Salvando…' : confirmProvisional ? 'Transformar em cliente' : initial.id ? 'Salvar alterações' : 'Salvar cliente'}
          </Button>
        </DialogFooter>
      )}
    </form>
  );
}

function FormCard({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-white/10 bg-white/3 p-4 sm:p-5 ${className}`}>{children}</div>;
}

function CardTitle({ icon, text, children }: { icon: ReactNode; text?: string; children: ReactNode }) {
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

function StatusText({ status }: { status: Status | null }) {
  return (
    <span role="status" className={status?.tone === 'warning' ? 'text-amber-200' : 'text-slate-400'}>
      {status?.text}
    </span>
  );
}

function IconButton({ label, busy, onClick, children }: { label: string; busy: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} data-tip={label} disabled={busy} onClick={onClick} className="grid size-11 place-items-center rounded-lg text-slate-300 hover:bg-white/8 hover:text-white">
      {busy ? <Spinner /> : children}
    </button>
  );
}

/** Código do país + número. A lista mostra os nomes; fechada, aparece só a bandeira e o código. */
function PhoneField({ id, label, value, onChange, required }: { id: string; label: string; value: PhoneDraft; onChange: (value: PhoneDraft) => void; required?: boolean }) {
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
