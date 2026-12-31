'use client';

import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  ExternalLink,
  FileText,
  History,
  Layers,
  Link2,
  ListChecks,
  Paperclip,
  Percent,
  PencilRuler,
  ReceiptText,
  ShoppingCart,
  User,
  UserRoundCog,
  type LucideIcon,
} from 'lucide-react';
import { loadTransactionActivity } from '@/app/actions/finance';
import type { DocumentParent, FinanceData, TransactionRow } from '@/lib/domain/finance';
import type { Party } from '@/lib/domain/finance-party';
import type { Contact, HistoryEvent, SourceDocument, TransactionActivity } from '@/lib/domain/transaction-activity';
import { formatBRL, formatDate, formatPhone } from '@/lib/format';
import { Alert } from '@/components/ui/layout';
import { AdjustmentsTab } from './adjustments-tab';
import { TransactionFiles } from './documents';
import { Card, Empty, Info, Tag, TransactionBody, flatButton, infoGrid } from './transaction-layout';
import { TransactionInstallments } from './transaction-installments';

export type TransactionTab = 'details' | 'installments' | 'adjustments' | 'party' | 'source' | 'files' | 'history';
type Activity = {
  data?: TransactionActivity;
  error: boolean;
  retry: () => void;
  replace: (data: TransactionActivity) => void;
};

export function useTransactionActivity(id?: string): Activity {
  const [data, setData] = useState<TransactionActivity>();
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!id) return;
    let active = true;
    loadTransactionActivity(id)
      .then((result) => {
        if (active) setData(result);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [id, attempt]);
  return {
    data,
    error,
    replace: setData,
    retry: () => {
      setError(false);
      setAttempt((v) => v + 1);
    },
  };
}

const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const personName = (data: FinanceData, id: string) => data.people.find((p) => p.value === id)?.label ?? 'Usuário inativo';
const optionName = (data: FinanceData, id: string | null) => data.options.find((o) => o.id === id)?.name;

/** O que é preciso saber antes de abrir qualquer aba: esta linha é a baixa de um título, ou um título com baixas parciais. */
export function TransactionBanners({ row, data, activity }: { row: TransactionRow; data: FinanceData; activity: Activity }) {
  const { title, payments = [] } = activity.data ?? {};
  if (!title) return null;
  if (row.status === 'paid' && row.settlement_id && !row.entry_immediate)
    return (
      <div className="shrink-0 border-b border-amber-500/30 bg-amber-500/10 px-4 py-3 sm:px-6">
        <p className="text-xs font-medium uppercase tracking-wide text-amber-300">Pagamento de um título</p>
        <p className="mt-1 text-sm">
          Este lançamento é o dinheiro que {row.direction === 'IN' ? 'entrou' : 'saiu'} pela baixa do título{' '}
          <strong>{title.description}</strong>.
        </p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          O título vale {formatBRL(title.total)}
          {title.balance > 0
            ? `, já teve ${formatBRL(title.paid)} em baixas e continua em aberto por ${formatBRL(title.balance)}.`
            : ' e está quitado.'}{' '}
          Para desfazer, use “Estornar baixa” nas ações da lista: o título volta a dever a parte dela.
        </p>
      </div>
    );
  if (row.realized || !payments.length) return null;
  return (
    <div className="max-h-40 shrink-0 overflow-y-auto border-b border-amber-500/30 bg-amber-500/5 px-4 py-3 sm:px-6">
      <p className="text-xs font-medium uppercase tracking-wide text-amber-300">Pagamentos deste título</p>
      <ul className="mt-2 space-y-1.5">
        {payments.map((payment) => (
          <li key={payment.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm">
            <span className="min-w-0">
              <span className="tabular-nums">{formatDate(payment.date)}</span>
              <span className="text-muted-foreground">
                {[optionName(data, payment.method_id), optionName(data, payment.account_id)]
                  .filter(Boolean)
                  .map((name) => ' · ' + name)}
              </span>
            </span>
            <strong className="tabular-nums">{formatBRL(payment.amount)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

const contactKinds = {
  customer: { tab: 'Cliente', title: 'Cliente vinculado', name: 'Nome / Razão social', other: 'Nome fantasia', icon: User },
  supplier: { tab: 'Fornecedor', title: 'Fornecedor vinculado', name: 'Nome', other: 'Razão social', icon: Building2 },
  user: { tab: 'Usuário', title: 'Usuário vinculado', name: 'Nome', other: '', icon: User },
};

function ContactCard({ contact }: { contact: Contact }) {
  const labels = contactKinds[contact.kind];
  return (
    <Card icon={labels.icon} title={labels.title}>
      <dl className={infoGrid}>
        <Info label={labels.name}>{contact.name}</Info>
        {contact.otherName && <Info label={labels.other}>{contact.otherName}</Info>}
        {contact.kind !== 'user' && <Info label="CPF / CNPJ">{contact.document}</Info>}
        <Info label="Telefone">{formatPhone(contact.phone)}</Info>
        <Info label="E-mail">{contact.email}</Info>
        {contact.kind === 'supplier' && <Info label="Contato">{contact.contactName}</Info>}
        {contact.kind !== 'user' && (
          <Info label="Endereço" wide>
            {contact.address}
          </Info>
        )}
      </dl>
    </Card>
  );
}

/**
 * Quem pagou ou recebeu, por extenso. Só leitura: a troca é feita na aba Detalhes. O cadastro carregado é o que está
 * gravado; enquanto uma troca não for salva, ele descreveria outra pessoa e por isso não aparece.
 */
function PartyTab({
  party,
  activity,
  readOnly,
  userLinked,
}: {
  party: Party | null;
  activity: TransactionActivity;
  readOnly: boolean;
  /** Usuário vinculado à parte, junto com a contraparte. */
  userLinked: string | null;
}) {
  const linked = party && party.kind !== 'loose' ? party : null;
  const saved = linked && [activity.contact, activity.user].find((c) => c?.kind === linked.kind && c.id === linked.id);
  const apart = linked?.kind !== 'user' && activity.user?.id === userLinked ? activity.user : null;
  return (
    <>
      {saved ? (
        <ContactCard contact={saved} />
      ) : party ? (
        <>
          <Card icon={User} title="Pagador / recebedor">
            <dl className={infoGrid}>
              <Info label="Nome">{party.name}</Info>
              <Info label="CPF / CNPJ">{party.document}</Info>
            </dl>
          </Card>
          <p className={'text-xs ' + (linked ? 'text-amber-300' : 'text-muted-foreground')}>
            {linked
              ? 'Cadastro trocado na aba Detalhes e ainda não salvo. Telefone, e-mail e endereço aparecem aqui depois de salvar.'
              : 'Esta transação não tem cadastro vinculado: os dados acima foram digitados no lançamento.' +
                (readOnly ? '' : ' Para vincular um cadastro, use a aba Detalhes.')}
          </p>
        </>
      ) : (
        <Empty>Esta transação não tem pagador informado.</Empty>
      )}
      {apart && <ContactCard contact={apart} />}
    </>
  );
}

const sourceName = (source: SourceDocument) => source.kind + ' #' + source.number;

function SourceTab({ source, embedded }: { source: SourceDocument; embedded: boolean }) {
  return (
    <Card
      icon={ShoppingCart}
      title={sourceName(source)}
      action={
        embedded ? null : (
          <a href={source.href} target="_blank" rel="noopener noreferrer" className={flatButton}>
            <ExternalLink className="size-3.5" aria-hidden />
            Abrir documento
          </a>
        )
      }
    >
      <dl className={infoGrid}>
        <Info label="Status">
          <Tag>{source.status}</Tag>
        </Info>
        <Info label="Valor total">{formatBRL(source.total)}</Info>
        <Info label={source.kind === 'Pedido' ? 'Data do pedido' : 'Data da ' + source.kind.toLowerCase()}>
          {formatDate(source.date)}
        </Info>
        {source.remaining !== undefined && <Info label="Falta pagar">{formatBRL(source.remaining)}</Info>}
      </dl>
    </Card>
  );
}

function EventCard({
  icon,
  title,
  empty,
  events,
  amounts,
  data,
}: {
  icon: LucideIcon;
  title: string;
  empty: string;
  events: HistoryEvent[];
  /** Mostra só o valor antes e depois. */
  amounts?: boolean;
  data: FinanceData;
}) {
  return (
    <Card icon={icon} title={title}>
      {events.length ? (
        <ul className="space-y-2">
          {events.map((event, index) => (
            <li key={index} className="border border-border px-3 py-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                {amounts && event.amounts ? (
                  <span className="flex items-center gap-1.5 font-medium tabular-nums">
                    {formatBRL(event.amounts[0])}
                    <ArrowRight className="size-3 text-muted-foreground" aria-label="para" />
                    {formatBRL(event.amounts[1])}
                  </span>
                ) : (
                  <span className="font-medium">{event.label}</span>
                )}
                {event.amount != null && <strong className="tabular-nums">{formatBRL(event.amount)}</strong>}
              </div>
              {event.detail && !amounts && (
                <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">{event.detail}</p>
              )}
              <p className="mt-1 text-xs text-muted-foreground">
                <time dateTime={event.created_at}>{dateTime.format(new Date(event.created_at))}</time> ·{' '}
                {personName(data, event.user_id)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </Card>
  );
}

function HistoryTab({ row, data, activity }: { row: TransactionRow; data: FinanceData; activity: TransactionActivity }) {
  const { history, settlement } = activity;
  const created = history.at(-1);
  const last = history.length > 1 ? history[0] : undefined;
  return (
    <>
      <Card icon={ReceiptText} title="Baixa do pagamento">
        {settlement ? (
          <dl className={infoGrid}>
            <Info label="Vencimento">{formatDate(settlement.due)}</Info>
            <Info label={row.direction === 'IN' ? 'Recebido em' : 'Pago em'}>{formatDate(row.date)}</Info>
            <Info label="Baixado por">{personName(data, settlement.user_id)}</Info>
            <Info label="Forma de pagamento na baixa">{optionName(data, row.method_id)}</Info>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            {row.realized
              ? 'Esta transação já foi registrada como realizada e não passou pela etapa de baixa.'
              : 'Nenhuma baixa registrada. O histórico é gravado quando o lançamento pendente é baixado.'}
          </p>
        )}
      </Card>
      <EventCard
        icon={PencilRuler}
        title="Ajustes de valor"
        empty="Os valores nunca foram ajustados depois do registro."
        events={history.filter((e) => e.amounts)}
        amounts
        data={data}
      />
      <EventCard
        icon={UserRoundCog}
        title="Pagador / recebedor"
        empty="O pagador/recebedor nunca foi trocado depois do registro."
        events={history.filter((e) => e.party)}
        data={data}
      />
      <EventCard icon={ListChecks} title="Movimentações do lançamento" empty="" events={history} data={data} />
      <Card icon={History} title="Auditoria">
        <dl className={infoGrid}>
          <Info label="Criada em">{created && dateTime.format(new Date(created.created_at))}</Info>
          <Info label="Criada por">{created && personName(data, created.user_id)}</Info>
          <Info label="Última alteração">{last && dateTime.format(new Date(last.created_at))}</Info>
          <Info label="Alterada por">{last && personName(data, last.user_id)}</Info>
        </dl>
      </Card>
    </>
  );
}

export function TransactionTabs({
  row,
  data,
  activity,
  party,
  userLinked,
  embedded,
  tab,
  visitedFiles,
  onTabChange,
  busy,
  readOnly,
  dirty,
  onSaved,
  onAdjusted,
}: {
  row: TransactionRow;
  data: FinanceData;
  activity: Activity;
  /** Pagador ou recebedor como está no formulário, salvo ou não. */
  party: Party | null;
  userLinked: string | null;
  /** Aberta dentro da ficha do pedido ou da venda. */
  embedded: boolean;
  tab: TransactionTab;
  visitedFiles: boolean;
  onTabChange: (tab: TransactionTab) => void;
  busy: boolean;
  readOnly: boolean;
  /** Há alterações na aba Detalhes que se perderiam ao salvar as parcelas. */
  dirty: boolean;
  onSaved: () => void;
  onAdjusted: (id: string) => Promise<void>;
}) {
  const details = activity.data;
  const source = details?.source ?? null;
  // A aba leva o nome do documento, e só existe quando há um
  const sourceTab = source?.kind ?? (row.purchase_id ? 'Pedido' : row.origin === 'Venda ou troca' ? 'Venda' : null);
  const tabs: [TransactionTab, string, LucideIcon][] = [
    ['details', 'Detalhes', FileText],
    ['installments', 'Parcelas', Layers],
    ['adjustments', 'Acréscimos e descontos', Percent],
    ['party', party && party.kind !== 'loose' ? contactKinds[party.kind].tab : 'Cliente', User],
    ...(sourceTab ? [['source', sourceTab, Link2] as [TransactionTab, string, LucideIcon]] : []),
    ['files', 'Anexos', Paperclip],
    ['history', 'Histórico', History],
  ];
  const parents: DocumentParent[] = [
    ...(row.realized ? [{ movement_id: row.id }] : []),
    ...(row.entry_id ? [{ entry_id: row.entry_id }] : []),
  ];
  return (
    <>
      <nav
        aria-label="Seções da transação"
        className="flex shrink-0 overflow-x-auto border-b border-border bg-background [scrollbar-width:none]"
      >
        {tabs.map(([id, label, Icon]) => (
          <button
            type="button"
            key={id}
            disabled={busy}
            aria-pressed={tab === id}
            onClick={(e) => {
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              onTabChange(id);
            }}
            className="flex h-11 min-w-fit flex-1 shrink-0 items-center justify-center gap-2 border-r border-b-2 border-r-border border-b-transparent px-4 text-xs font-bold uppercase tracking-[0.06em] text-muted-foreground transition-colors last:border-r-0 hover:bg-muted/50 hover:text-foreground aria-pressed:border-b-money-sale aria-pressed:bg-money-sale/10 aria-pressed:text-money-sale"
          >
            <Icon className="size-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </nav>
      {tab !== 'details' && tab !== 'files' && (
        <TransactionBody key={tab}>
          {activity.error ? (
            <Alert>
              Não foi possível carregar os dados.{' '}
              <button type="button" className={flatButton} onClick={activity.retry}>
                Tentar novamente
              </button>
            </Alert>
          ) : !details ? (
            <p role="status" className="py-10 text-center text-sm text-muted-foreground">
              Carregando…
            </p>
          ) : tab === 'party' ? (
            <PartyTab party={party} activity={details} readOnly={readOnly} userLinked={userLinked} />
          ) : tab === 'adjustments' ? (
            <AdjustmentsTab
              row={row}
              data={data}
              activity={details}
              readOnly={readOnly}
              dirty={dirty}
              onAdjusted={onAdjusted}
            />
          ) : tab === 'history' ? (
            <HistoryTab row={row} data={data} activity={details} />
          ) : tab === 'source' ? (
            source ? (
              <SourceTab source={source} embedded={embedded} />
            ) : (
              <Empty>O documento de origem não está mais disponível.</Empty>
            )
          ) : details.schedule ? (
            <TransactionInstallments
              schedule={details.schedule}
              row={row}
              source={source ? sourceName(source) : undefined}
              readOnly={readOnly}
              dirty={dirty}
              onSaved={onSaved}
            />
          ) : (
            <Empty>Esta transação já nasceu realizada e não faz parte de um parcelamento.</Empty>
          )}
        </TransactionBody>
      )}
      {visitedFiles && (
        <TransactionBody hidden={tab !== 'files'}>
          {parents.length ? (
            <TransactionFiles parents={parents} />
          ) : (
            <Empty>Anexe o comprovante ao registrar a baixa desta parcela.</Empty>
          )}
        </TransactionBody>
      )}
    </>
  );
}
