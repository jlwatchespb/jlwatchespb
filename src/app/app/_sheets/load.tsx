import { requireSession } from '@/lib/auth/session';
import { getProfile, getStoreSettings, listDeals } from '@/lib/domain/app-data';
import { listItemTypes } from '@/lib/domain/item-types';
import { listPurchaseStatuses } from '@/lib/domain/purchase-statuses';
import { listSuppliers, supplierName } from '@/lib/domain/suppliers';
import { formatBRL, formatDate } from '@/lib/format';
import { isSheet } from '@/components/ui/sheet-path';
import { DialogHeader } from '@/components/ui/responsive-dialog';
import { ButtonLink } from '@/components/ui/button';
import { Row } from '@/components/ui/layout';
import { DealEditor } from '@/components/app/deal-editor';
import { DealTabs } from '@/components/app/finance/deal-tabs';
import { todayISO } from '@/lib/domain/loan-plan';
import { FeedbackForm } from '@/components/app/account-privacy-actions';
import { ProfileForm, PasswordForm, StoreForm } from '@/components/app/account-forms';
import { MemberCard, NewMemberForm } from '@/components/app/team-panel';
import { ItemTypeEditor } from '@/components/app/item-types-panel';
import { PurchaseStatusEditor } from '@/components/app/purchase-statuses-panel';
import { SupplierEditor } from '@/components/app/suppliers-panel';
import Customer from './customer';
import NewCustomer from './new-customer';
import Item from './item';
import NewItem from './new-item';
import Purchase from './purchase';
import NewPurchase from './new-purchase';
import Loan from './loan';
import Sale from './sale';
import Trade from './trade';
import Receive from './receive';

// Apenas a ficha solicitada atravessa a fronteira servidor/cliente.
export async function loadSheet(href: string) {
  if (typeof href !== 'string' || !isSheet(href.split(/[?#]/)[0])) return null;
  const url = new URL(href, 'https://internal.invalid');
  const [, , module, id, edit] = url.pathname.split('/');
  const query = Object.fromEntries(url.searchParams);
  const props = { params: Promise.resolve({ id }), searchParams: Promise.resolve(query) };
  switch (module) {
    case 'estoque':
      return id === 'novo' ? NewItem(props) : Item(props);
    case 'clientes':
      return id === 'novo' ? NewCustomer(props) : Customer({ ...props, confirm: query.confirmar === '1' });
    case 'compras':
      return id === 'nova' ? NewPurchase() : Purchase(props);
    case 'emprestimos':
      return id === 'novo' ? null : Loan(props);
    case 'vendas':
    case 'negocios': {
      if (module === 'vendas' && id === 'nova') return Sale(props);
      const { supabase } = await requireSession();
      const [deal] = await listDeals(supabase, id);
      if (!deal) return null;
      if (edit === 'editar') return <DealEditor deal={deal} today={todayISO()} />;
      return (
        <>
          <DialogHeader title={deal.title} subtitle={deal.typeLabel + ' · ' + formatDate(deal.date)} />
          <DealTabs
            id={deal.id}
            general={
              <>
                <Row label="Cliente" value={deal.customerName} />
                <Row label="Total" value={formatBRL(deal.totalValue)} strong />
                {deal.received > 0 && <Row label="Recebido" value={formatBRL(deal.received)} />}
                {deal.toReceive > 0 && <Row label="A receber" value={formatBRL(deal.toReceive)} tone="amber" />}
                {deal.paid > 0 && <Row label="Pago" value={formatBRL(deal.paid)} />}
                {deal.toPay > 0 && <Row label="A pagar" value={formatBRL(deal.toPay)} tone="rose" />}
                {deal.notes && <p className="mt-4 whitespace-pre-wrap wrap-anywhere text-slate-300">{deal.notes}</p>}
                <ButtonLink className="mt-4" href={`/app/clientes/${deal.customerId}`}>
                  Ver cliente
                </ButtonLink>
              </>
            }
          />
        </>
      );
    }
    case 'trocas':
      return Trade(props);
    case 'receber':
      return Receive(props);
    case 'conta': {
      const { supabase, user } = await requireSession();
      if (id === 'senha')
        return (
          <>
            <DialogHeader title="Alterar senha" />
            <PasswordForm />
          </>
        );
      if (id === 'feedback')
        return (
          <>
            <DialogHeader title="Enviar relato" />
            <FeedbackForm />
          </>
        );
      if (id === 'loja')
        return (
          <>
            <DialogHeader title="Dados da loja" />
            <StoreForm {...await getStoreSettings(supabase)} />
          </>
        );
      const profile = await getProfile(supabase, user.id, user.email ?? '');
      return (
        <>
          <DialogHeader title="Seus dados" />
          <ProfileForm fullName={profile.fullName} phone={profile.phone} />
        </>
      );
    }
    case 'configuracoes': {
      const { supabase } = await requireSession();
      if (id === 'fornecedores') {
        const supplier = edit === 'novo' ? undefined : (await listSuppliers(supabase)).find((s) => s.id === edit);
        if (!supplier && edit !== 'novo') return null;
        return (
          <>
            <DialogHeader title={supplier ? supplierName(supplier) : 'Novo fornecedor'} />
            <SupplierEditor supplier={supplier} />
          </>
        );
      }
      if (id === 'status') {
        const status = edit === 'novo' ? undefined : (await listPurchaseStatuses(supabase)).find((s) => s.code === edit);
        if (!status && edit !== 'novo') return null;
        return (
          <>
            <DialogHeader title={status ? 'Editar status' : 'Novo status'} />
            <PurchaseStatusEditor status={status} />
          </>
        );
      }
      const type = edit === 'novo' ? undefined : (await listItemTypes(supabase)).find((t) => t.code === edit);
      if (!type && edit !== 'novo') return null;
      return (
        <>
          <DialogHeader title={type ? 'Editar tipo' : 'Novo tipo'} />
          <ItemTypeEditor type={type} />
        </>
      );
    }
    case 'usuarios': {
      const { supabase, user } = await requireSession();
      if (id === 'novo')
        return (
          <>
            <DialogHeader title="Novo usuário" />
            <NewMemberForm />
          </>
        );
      const { data, error } = await supabase.from('profiles').select('id, full_name, email, is_active').eq('id', id).is('removed_at', null).maybeSingle();
      if (error) throw error;
      if (!data) return null;
      return (
        <>
          <DialogHeader title="Usuário" />
          <MemberCard member={{ id, fullName: data.full_name || 'Usuário', email: data.email, active: data.is_active, self: id === user.id }} />
        </>
      );
    }
    default:
      return null;
  }
}
