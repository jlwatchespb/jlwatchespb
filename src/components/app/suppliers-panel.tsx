'use client';
// Configurações → Fornecedores: cadastro completo, com busca de CEP e CNPJ. Nada é obrigatório.
import { useRef, useState, useTransition } from 'react';
import { Globe, IdCard, Mail, MapPin, Phone, Truck } from 'lucide-react';
import { saveSupplierAction, setSupplierActiveAction } from '@/app/actions/suppliers';
import { isCompanyDocument, maskDocument, supplierName, type Supplier, type SupplierOption } from '@/lib/domain/suppliers';
import { cleanCnpj, isValidCnpj } from '@/lib/document';
import { joinPhone } from '@/lib/countries';
import type { CompanyResult } from '@/lib/lookup';
import { AddressFields, CardTitle, consult, FormCard, IconButton, masked, phoneDraft, PhoneField, StatusText, type Status } from '@/components/app/contact-fields';
import { DialogFooter, useDialog } from '@/components/ui/responsive-dialog';
import { Button } from '@/components/ui/button';
import { RecordActions } from './record-actions';
import { TextAreaField, TextField } from '@/components/ui/form';
import { Alert, Badge, Card } from '@/components/ui/layout';

const OFFLINE = 'Sem conexão. Atualize a tela e confira antes de tentar de novo.';

const sheetOf = (id: string) => `/app/configuracoes/fornecedores/${id}`;

export function SupplierCard({ supplier }: { supplier: Supplier }) {
  const name = supplierName(supplier);
  const details = [supplier.document, [supplier.city, supplier.state].filter(Boolean).join('/'), supplier.phone].filter((v) => v && v !== name);
  return (
    <Card className="relative">
      <h3 className="font-semibold min-h-8 pr-11 wrap-anywhere">
        {name} {!supplier.is_active && <Badge>Desativado</Badge>}
      </h3>
      <p className="mt-1 text-sm text-slate-400">{details.join(' · ') || 'Só o nome cadastrado'}</p>
      <div className="absolute right-2 top-2">
        <RecordActions kind="suppliers" recordId={supplier.id} name={name} links={[{ label: 'Editar', href: sheetOf(supplier.id) }]} />
      </div>
    </Card>
  );
}

/** `onCreated`: cadastro feito no meio de outro; recebe o fornecedor novo no lugar de abrir a ficha dele. */
export function SupplierEditor({ supplier, onCreated }: { supplier?: Supplier; onCreated?: (supplier: SupplierOption) => void }) {
  const { onSaved } = useDialog();
  const [f, setF] = useState({
    title: supplier?.title ?? '',
    legal_name: supplier?.legal_name ?? '',
    document: supplier?.document ?? '',
    state_registration: supplier?.state_registration ?? '',
    contact_name: supplier?.contact_name ?? '',
    email: supplier?.email ?? '',
    website: supplier?.website ?? '',
    country: supplier?.country ?? 'BR',
    postal_code: supplier?.postal_code ?? '',
    street: supplier?.street ?? '',
    street_number: supplier?.street_number ?? '',
    complement: supplier?.complement ?? '',
    district: supplier?.district ?? '',
    city: supplier?.city ?? '',
    state: supplier?.state ?? '',
    city_code: '',
    notes: supplier?.notes ?? '',
  });
  const [phone, setPhone] = useState(() => phoneDraft(supplier?.phone));
  const [cnpjStatus, setCnpjStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const form = useRef<HTMLFormElement>(null);

  const patch = (values: Partial<typeof f>) => setF((current) => ({ ...current, ...values }));
  const set = (key: keyof typeof f) => (e: { target: { value: string } }) => patch({ [key]: e.target.value });
  const national = f.country === 'BR';

  const searchCnpj = async (raw: string) => {
    const cnpj = cleanCnpj(raw);
    if (!isValidCnpj(cnpj)) return setCnpjStatus({ text: 'Digite um CNPJ válido para buscar os dados.', tone: 'warning' });
    setCnpjStatus({ text: 'Buscando empresa…', tone: 'busy' });
    const res = await consult<CompanyResult>('cnpj', cnpj);
    // O documento pode ter mudado enquanto a resposta não chegava
    if (cleanCnpj(form.current?.querySelector<HTMLInputElement>('[name=document]')?.value ?? '') !== cnpj) return;
    if ('error' in res) return setCnpjStatus({ text: res.error, tone: 'warning' });
    const { situation, phone: found, email, name, trade_name, ...data } = res.data;
    // O que a Receita não informa não apaga o que já foi digitado; título e contato digitados sempre ficam
    const filled = Object.fromEntries(Object.entries({ ...data, legal_name: name }).filter(([, value]) => value));
    setF((c) => ({ ...c, ...filled, title: c.title || trade_name || name, email: c.email || email }));
    setPhone((c) => (c.number || !found ? c : phoneDraft(found)));
    setCnpjStatus(situation && situation !== 'ATIVA' ? { text: `Dados preenchidos. Situação na Receita: ${situation.toLowerCase()}.`, tone: 'warning' } : { text: 'Dados preenchidos.' });
  };
  const changeDocument = (value: string) => {
    patch({ document: value });
    setCnpjStatus(null);
    if (national && !f.legal_name.trim() && isValidCnpj(value) && cleanCnpj(value) !== cleanCnpj(f.document)) void searchCnpj(value);
  };

  const run = (action: () => Promise<{ ok: true; id?: string } | { ok: false; error: string }>, message: string) =>
    startTransition(async () => {
      setError(null);
      try {
        const res = await action();
        if (!res.ok) setError(res.error);
        else if (onCreated && res.id) {
          const text = (value: string) => value.trim() || null;
          onCreated({ id: res.id, name: supplierName({ title: text(f.title), legal_name: text(f.legal_name), document: text(f.document) }), document: text(f.document) });
        } else onSaved(message, sheetOf(res.id ?? supplier!.id));
      } catch {
        setError(OFFLINE);
      }
    });

  return (
    <form
      id="supplier-form"
      ref={form}
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveSupplierAction({ ...f, phone: joinPhone(phone.country, phone.number) }, supplier?.id), 'Fornecedor salvo.');
      }}
    >
      <FormCard className="space-y-4">
        <CardTitle icon={<Truck />} text="Nenhum campo é obrigatório. Complete quando tiver os dados.">
          Identificação
        </CardTitle>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <TextField label="Título" value={f.title} onChange={set('title')} maxLength={80} autoComplete="off" placeholder="Como ele aparece nos pedidos" />
          <TextField
            label={national ? 'CPF ou CNPJ' : 'Documento'}
            name="document"
            value={f.document}
            onChange={(e) => changeDocument(national ? masked(maskDocument)(e) : e.target.value)}
            onBlur={() => national && patch({ document: maskDocument(f.document) })}
            maxLength={30}
            autoCapitalize="characters"
            autoComplete="off"
            hint={<StatusText status={cnpjStatus} />}
            action={
              national && isCompanyDocument(f.document) ? (
                <IconButton label="Buscar dados do CNPJ" busy={cnpjStatus?.tone === 'busy'} onClick={() => void searchCnpj(f.document)}>
                  <IdCard className="size-5" aria-hidden />
                </IconButton>
              ) : undefined
            }
          />
          <TextField label="Razão social ou nome completo" value={f.legal_name} onChange={set('legal_name')} maxLength={150} autoComplete="off" />
          <TextField label="Inscrição estadual" value={f.state_registration} onChange={set('state_registration')} maxLength={20} autoComplete="off" />
        </div>
      </FormCard>

      <FormCard className="space-y-4">
        <CardTitle icon={<Phone />}>Contato</CardTitle>
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <TextField label="Quem atende" value={f.contact_name} onChange={set('contact_name')} maxLength={80} autoComplete="off" />
          <PhoneField id="supplier-phone" label="Telefone" value={phone} onChange={setPhone} />
          <TextField label="E-mail" icon={<Mail />} type="email" value={f.email} onChange={set('email')} maxLength={160} autoComplete="off" placeholder="contato@email.com" />
          <TextField label="Site ou rede social" icon={<Globe />} value={f.website} onChange={set('website')} maxLength={200} autoComplete="off" />
        </div>
      </FormCard>

      <FormCard className="space-y-4">
        <CardTitle icon={<MapPin />}>Endereço</CardTitle>
        <AddressFields
          value={f}
          onChange={(values) => {
            patch(values);
            if (values.country) setCnpjStatus(null);
          }}
        />
      </FormCard>

      <FormCard>
        <TextAreaField label="Observações" value={f.notes} onChange={set('notes')} maxLength={1000} />
      </FormCard>

      {supplier ? (
        <Button variant="secondary" disabled={pending} onClick={() => run(() => setSupplierActiveAction(supplier.id, !supplier.is_active), supplier.is_active ? 'Fornecedor desativado.' : 'Fornecedor ativado.')}>
          {supplier.is_active ? 'Desativar' : 'Ativar'} {supplierName(supplier)}
        </Button>
      ) : null}
      {error ? <Alert>{error}</Alert> : null}
      <DialogFooter>
        <Button form="supplier-form" type="submit" loading={pending}>
          {pending ? 'Salvando…' : supplier ? 'Salvar alterações' : 'Cadastrar fornecedor'}
        </Button>
      </DialogFooter>
    </form>
  );
}
