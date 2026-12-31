'use client';

import { useState } from 'react';
import { CalendarClock, CircleDollarSign, CreditCard, FileCheck2, Save, Tags, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { financeCommand, loadTransaction, loadTransactionActivity, settleDeal } from '@/app/actions/finance';
import {
  choices,
  defaultId,
  type DealBalance,
  type FinanceData,
  type OrderBalance,
  type TransactionRow,
} from '@/lib/domain/finance';
import type { UserOption } from '@/lib/domain/app-data';
import { todayISO } from '@/lib/domain/loan-plan';
import { brandsFor, emptyFee, feeOf, formatPercent } from '@/lib/domain/finance-adjustments';
import { documentDraft, documentPayload, sameDocument, type DocumentDraft } from '@/lib/domain/finance-document';
import { checkPlan, monthlyFrom, planPayload, splitEvenly as split, type PlanPart } from '@/lib/finance/installment-plan';
import { formatBRL, moneyInputValue, parseMoneyInput } from '@/lib/format';
import { Button } from '@/components/ui/button';
import { DateField } from '@/components/ui/date-field';
import { Modal } from '@/components/ui/modal';
import { MoneyField, SelectField, TextAreaField, TextField } from '@/components/ui/form';
import { TransactionBanners, TransactionTabs, useTransactionActivity, type TransactionTab } from './transaction-details';
import {
  Empty,
  Info,
  Lockable,
  Section,
  Tag,
  Toggle,
  TransactionBody,
  TransactionFooter,
  TransactionWindow,
  fieldGrid,
  fieldPairs,
  infoGrid,
  states,
  statusTone,
} from './transaction-layout';
import { DocumentFields } from './document-fields';
import { FilePicker, uploadDocuments } from './documents';
import { FeeFields } from './fee-fields';
import { InstallmentPlan } from './parts-editor';
import { Counterparty } from './counterparty';
import { partyColumns, partyOf, partyProblem, sameParty, type Party } from '@/lib/domain/finance-party';
import { SelectorField } from '@/components/app/selects/record-select';
import { UserSelect } from '@/components/app/selects/user-select';

export type TransactionMode = { action: 'create' } | { action: 'edit' | 'settle'; row: TransactionRow };
/** Pergunta feita ao salvar, antes de gravar. */
type Question = 'replace' | 'overdue' | 'category';
type Answers = { replace?: true; overdue?: true; category?: boolean };

const isWhole = (row: TransactionRow) => !row.realized && row.editable;
/** O valor que o formulário edita: o total do título, o saldo da parcela ou o valor cobrado na baixa. */
const amountOf = (row: TransactionRow) => (isWhole(row) ? row.entry_amount : row.gross_amount);
const dateOf = (row: TransactionRow) => (isWhole(row) ? (row.first_due ?? row.date) : row.date);

/** O vínculo vem de onde a janela foi aberta: `order` (pedido), `deal` (venda ou troca) ou nenhum (lançamento avulso). */
export function TransactionDialog({
  mode,
  order,
  deal,
  data,
  locked,
  onClose,
  onSaved,
  onChanged,
}: {
  mode: TransactionMode;
  order?: OrderBalance;
  deal?: DealBalance;
  data: FinanceData;
  locked: boolean;
  onClose: () => void;
  onSaved: (tab?: string) => void;
  /** Algo foi gravado, mas a janela continua aberta. */
  onChanged: () => void;
}) {
  const [row, setRow] = useState('row' in mode ? mode.row : undefined);
  // Na venda, o valor já foi lançado ao vender: uma transação nova liquida o saldo dela.
  const dealOpen = mode.action === 'create' ? deal?.open : undefined;
  const settle = mode.action === 'settle' || Boolean(dealOpen);
  const editing = mode.action === 'edit';
  const [tab, setTab] = useState<TransactionTab>('details');
  const [visitedFiles, showFiles] = useState(false);
  function selectTab(next: TransactionTab) {
    setTab(next);
    if (next === 'files') showFiles(true);
  }
  const activity = useTransactionActivity(editing ? row?.id : undefined);
  const { options } = data;
  const today = todayISO();
  const [requestId] = useState(() => crypto.randomUUID());
  const [direction, setDirection] = useState<'IN' | 'OUT'>(row?.direction ?? dealOpen?.direction ?? 'OUT');
  const [immediate, setImmediate] = useState(!editing || Boolean(row?.realized));
  const linked = order ?? data.purchases.find((o) => o.id === row?.purchase_id);
  const blocked = locked || linked?.stage === 'cancelado';
  const readOnly = editing && (blocked || !row?.can_edit);
  const scheduled = editing && !row?.realized;
  const whole = editing && Boolean(row && isWhole(row));
  // Com mais de uma parcela, valor e vencimentos têm o plano próprio, na aba Parcelas
  const planned = whole && (row?.total_installments ?? 1) > 1;
  const canSetAmount = !editing || (whole && !planned) || Boolean(row?.entry_immediate);
  const canSetDirection = !linked && (!editing || whole || Boolean(row?.entry_immediate));
  const canSetCompetence = !editing || Boolean(row?.entry_id);
  const initialAmount = row ? (editing ? amountOf(row) : row.amount) : (dealOpen?.next ?? order?.available);
  const [question, ask] = useState<Question | null>(null);
  const [amount, setAmount] = useState(moneyInputValue(initialAmount));
  const [account, setAccount] = useState(
    editing
      ? (row?.account_id ?? '')
      : (options.find((o) => o.id === row?.account_id && o.active)?.id ?? defaultId(options, 'account'))
  );
  const [method, setMethod] = useState(
    editing
      ? (row?.method_id ?? '')
      : (options.find((o) => o.id === row?.method_id && o.active)?.id ?? defaultId(options, 'method', 'pix'))
  );
  const [category, setCategory] = useState(
    row?.category_id ?? defaultId(options, 'category', linked ? 'purchase' : 'general')
  );
  const [chart, setChart] = useState(row?.chart_id ?? '');
  const [center, setCenter] = useState(row?.cost_center_id ?? '');
  // Na baixa, o documento do título já acompanha o movimento: aqui só entra um documento próprio dela
  const [initialDocument] = useState(editing && row?.document ? documentDraft(row.document) : null);
  const [document, setDocument] = useState<DocumentDraft | null>(initialDocument);
  // Na baixa, a contraparte já está no título e o usuário é informado à parte. Ao editar, os dois vínculos são mantidos.
  const separateUser = settle || Boolean(row?.linked_user_id && (row.customer_id || row.supplier_id || row.party_name));
  const [payer, setPayer] = useState<UserOption | null>(() => {
    if (!separateUser) return null;
    const person = data.people.find((u) => u.value === row?.linked_user_id);
    // Quem foi desativado continua na transação, mas não é sugerido em uma baixa nova
    if (!row?.linked_user_id || (!person && !editing)) return null;
    return { id: row.linked_user_id, name: person?.label ?? 'Usuário inativo', email: null };
  });
  const [initialParty] = useState<Party | null>(() => {
    if (row) {
      const saved = partyOf(row);
      if (!saved || saved.kind === 'loose') return saved;
      if (saved.kind === 'user')
        return { ...saved, name: data.people.find((u) => u.value === saved.id)?.label ?? saved.name };
      const contacts = saved.kind === 'customer' ? data.customers : data.suppliers;
      return { ...saved, document: contacts.find((c) => c.value === saved.id)?.document };
    }
    if (!linked?.supplier_id) return null;
    const supplier = data.suppliers.find((s) => s.value === linked.supplier_id);
    return {
      kind: 'supplier',
      id: linked.supplier_id,
      name: supplier?.label ?? linked.origin ?? 'Fornecedor',
      document: supplier?.document,
    };
  });
  const [party, setParty] = useState(initialParty);
  const userIsParty = !settle && party?.kind === 'user';
  const linkedUser = (userIsParty ? party.id : payer?.id) ?? null;
  const [description, setDescription] = useState(row?.description ?? (linked ? 'Pedido ' + linked.number : ''));
  const initialDate = row && editing ? dateOf(row) : today;
  const [date, setDate] = useState(initialDate);
  const [competence, setCompetence] = useState(row?.competence ?? (editing ? '' : today));
  const [parts, setParts] = useState<PlanPart[]>([{ key: 0, due: today, amount: moneyInputValue(initialAmount) }]);
  const [equal, setEqual] = useState(true);
  const planning = !editing && !immediate;
  const total = parseMoneyInput(amount);
  const canCharge = !editing && direction === 'IN';
  const [feeDraft, setFee] = useState(emptyFee);
  const brands = brandsFor(data.brands, account, method);
  const fee = feeOf(canCharge ? feeDraft : emptyFee, total, brands, planning ? parts.length : undefined);
  const [notes, setNotes] = useState(row?.notes ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const max = settle
    ? (row?.amount ?? dealOpen?.balance)
    : linked && canSetAmount
      ? linked.available + (editing ? (row?.entry_amount ?? 0) : 0)
      : undefined;
  const replacement =
    editing && row && (direction !== row.direction || (row.realized && parseMoneyInput(amount) !== initialAmount));
  const reclassified =
    editing && row
      ? [
          category !== row.category_id && 'a categoria',
          chart !== (row.chart_id ?? '') && 'o plano de conta',
          center !== (row.cost_center_id ?? '') && 'o centro de custo',
        ].filter((name) => name !== false)
      : [];
  // Outras parcelas em aberto do lançamento que podem receber a classificação nova. `undefined`: ainda não carregadas
  const siblings =
    row?.entry_id && !row.entry_immediate && !whole && reclassified.length
      ? activity.data?.schedule?.installments.filter((i) => i.own && i.balance > 0 && i.id !== row.id).length
      : 0;
  const missingDetails = editing && !row?.entry_id;
  const hasEdits =
    editing &&
    row &&
    !readOnly &&
    (direction !== row.direction ||
      parseMoneyInput(amount) !== initialAmount ||
      account !== (row.account_id ?? '') ||
      method !== (row.method_id ?? '') ||
      reclassified.length > 0 ||
      !sameDocument(document, initialDocument) ||
      linkedUser !== row.linked_user_id ||
      !sameParty(party, initialParty) ||
      description !== row.description ||
      date !== initialDate ||
      competence !== (row.competence ?? '') ||
      notes !== (row.notes ?? ''));
  const verb = direction === 'OUT' ? 'Pagamento' : 'Recebimento';

  type Kind = 'account' | 'category' | 'method' | 'chart' | 'cost_center' | 'document_type';
  const nameOf = (id: string) => options.find((o) => o.id === id)?.name ?? 'Não informado';
  function fieldOptions(kind: Kind, value: string) {
    const list = choices(kind === 'chart' ? options.filter((o) => o.direction === direction) : options, kind);
    if (editing && !list.some((o) => o.value === value)) list.unshift({ value, label: nameOf(value) });
    return list;
  }
  /** Plano de conta e centro de custo podem ficar em branco. */
  const optional = (kind: Kind, value: string) => [
    { value: '', label: 'Não informado' },
    ...fieldOptions(kind, value).filter((o) => o.value),
  ];
  function changeDirection(next: 'IN' | 'OUT') {
    setDirection(next);
    if (next !== direction) setChart(next === row?.direction ? (row.chart_id ?? '') : '');
  }
  function changeAmount(next: string) {
    setAmount(next);
    if (equal) setParts(split(parts, parseMoneyInput(next)));
  }
  function changeDate(next: string) {
    if (!planning) return setDate(next);
    // As seguintes acompanham o primeiro vencimento enquanto ninguém mexeu nelas
    const monthly = JSON.stringify(monthlyFrom(parts, 0)) === JSON.stringify(parts);
    const moved = parts.map((part, i) => (i ? part : { ...part, due: next }));
    setParts(monthly ? monthlyFrom(moved, 0) : moved);
  }
  // As bandeiras são da conta e da forma de pagamento: trocar uma delas desfaz a escolha
  function changePayment(set: (v: string) => void) {
    return (v: string) => {
      set(v);
      if (feeDraft.brandId) setFee(emptyFee);
    };
  }
  async function adjusted(id: string) {
    onChanged();
    try {
      const [next, details] = await Promise.all([loadTransaction(id), loadTransactionActivity(id)]);
      setRow(next);
      setAmount(moneyInputValue(amountOf(next)));
      setDate(dateOf(next));
      activity.replace(details);
    } catch {
      toast.warning('Ajuste salvo. Abra a transação de novo para ver os valores atualizados.');
      onSaved();
    }
  }

  async function submit(answers: Answers = {}) {
    if (busy || readOnly || blocked) return;
    setTab('details');
    const value = total;
    if (!value || (!planning && !date) || (!settle && (!description.trim() || (canSetCompetence && !competence))))
      return setError('Confira a descrição, o valor e as datas.');
    const unplanned = planning && checkPlan(parts, value).problem;
    if (unplanned) return setError(unplanned);
    if (fee.problem) return setError(fee.problem);
    if (canCharge && feeDraft.on && !fee.brand && !fee.discount)
      return setError('Informe o valor líquido recebido ou desligue a taxa de recebimento.');
    if (document && !document.type_id) return setError('Escolha o tipo do documento relacionado.');
    if (max !== undefined && Math.round(value * 100) > Math.round(max * 100))
      return setError('Valor máximo de ' + formatBRL(max) + '.');
    if (immediate && date > today)
      return setError(settle ? 'A data da baixa não pode ser futura.' : 'Para uma data futura, ative “Lançamento futuro”.');
    if ((!missingDetails && (!account || !method)) || !category)
      return setError('Selecione conta, forma de pagamento e categoria.');
    const unnamed = settle ? null : partyProblem(party);
    if (unnamed) return setError(unnamed);
    if (replacement && !answers.replace) return ask('replace');
    const plan = planPayload(parts);
    if (planning && plan[0].due < today && !answers.overdue) return ask('overdue');
    if (siblings !== 0 && answers.category === undefined) return ask('category');
    ask(null);
    setBusy(true);
    setError('');
    try {
      const { error, result } =
        deal && dealOpen
          ? await settleDeal(deal.id, {
              request_id: requestId,
              amount: value,
              date,
              account_id: account,
              method_id: method,
              linked_user_id: linkedUser,
              adjustments: fee.line && [fee.line],
              document: documentPayload(document),
            })
          : await financeCommand({
              action: mode.action,
              id: editing ? row?.entry_id : row?.id,
              ...(editing &&
                row && {
                  row_id: row.id,
                  previous_date: row.date,
                  previous_amount: row.amount,
                  confirm_replacement: !!replacement,
                  apply_category: Boolean(answers.category),
                }),
              revision: row?.revision,
              request_id: requestId,
              direction,
              immediate,
              amount: value,
              description,
              notes,
              competence: competence || null,
              ...(planning
                ? { date: plan[0].due, count: plan.length, parts: plan }
                : { date, count: whole ? (row?.total_installments ?? 1) : 1 }),
              ...(!editing && { adjustments: fee.line && [fee.line] }),
              document: documentPayload(document),
              account_id: account || null,
              method_id: method || null,
              category_id: category,
              ...(!settle && { chart_id: chart || null, cost_center_id: center || null }),
              purchase_id: row?.purchase_id ?? order?.id ?? null,
              ...partyColumns(party),
              linked_user_id: linkedUser,
            });
      if (!result) {
        setError(error || 'Não foi possível salvar.');
        return;
      }
      try {
        if (files.length && !result.id) throw new Error('Movimento não localizado.');
        if (files.length && result.id)
          await uploadDocuments(
            result.entity === 'cash_movements' ? { movement_id: result.id } : { entry_id: result.id },
            files
          );
        toast.success(editing ? 'Transação atualizada.' : immediate ? verb + ' registrado.' : 'Transação agendada.');
      } catch {
        toast.warning('Transação salva. Confira os comprovantes e anexe os que faltarem na transação.');
      }
      onSaved(
        mode.action === 'create' || (editing && row?.direction !== direction)
          ? immediate
            ? 'flow'
            : direction === 'OUT'
              ? 'out'
              : 'in'
          : undefined
      );
    } catch {
      setError('Falha na conexão. Tente novamente sem fechar a janela.');
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode.action === 'settle'
      ? 'Registrar baixa'
      : editing && row
        ? 'Transação #' + row.id.slice(0, 8).toUpperCase()
        : 'Nova transação';
  const context = linked
    ? 'Pedido #' + linked.number + (linked.origin ? ' · ' + linked.origin : '')
    : deal
      ? [deal.label, deal.title, deal.customer].filter(Boolean).join(' · ')
      : undefined;
  const parcel =
    row && !row.realized && row.total_installments
      ? 'Parcela ' + row.installment_number + '/' + row.total_installments
      : undefined;
  const instruction = settle
    ? 'Informe o valor total ou parcial movimentado em caixa.'
    : readOnly
      ? 'Visualize os dados da transação.'
      : editing
        ? 'Altere os dados da transação.'
        : 'Defina a movimentação, classifique o lançamento e identifique a contraparte.';
  const futureHint = !editing
    ? undefined
    : scheduled
      ? 'Use “Registrar baixa” nas ações da lista: ela guarda data, autor e histórico.'
      : row?.settlement_id
        ? 'Já baixada. Para desfazer, use “Estornar baixa” nas ações da lista.'
        : 'Movimento já realizado.';

  const typeField = (
    <Lockable locked={!canSetDirection}>
      <SelectField
        label="Tipo"
        value={row?.status === 'reversal' ? 'reversal' : direction}
        required
        onChange={(v) => {
          if (v === 'IN' || v === 'OUT') changeDirection(v);
        }}
        options={[
          { value: 'OUT', label: 'Despesa' },
          { value: 'IN', label: 'Receita' },
          ...(row?.status === 'reversal' ? [{ value: 'reversal', label: 'Estorno' }] : []),
        ]}
        hint={
          canSetDirection
            ? undefined
            : linked
              ? 'Gerada pelo pedido #' + linked.number + ': o tipo acompanha o documento.'
              : row?.origin === 'Venda ou troca'
                ? 'Gerada pela venda: o tipo acompanha o documento.'
                : 'Definido no registro do lançamento.'
        }
      />
    </Lockable>
  );
  const methodField = (
    <SelectField
      label="Forma de pagamento"
      value={method}
      options={fieldOptions('method', method)}
      onChange={changePayment(setMethod)}
      required={settle || !missingDetails || Boolean(row?.method_id)}
    />
  );
  const futureField = (
    <div className="space-y-1.5" data-locked={editing || undefined}>
      <label htmlFor="future-entry" className="block text-slate-300">
        Lançamento futuro
      </label>
      <Toggle
        id="future-entry"
        label="Lançamento futuro"
        value={!immediate}
        disabled={editing}
        onChange={(v) => {
          setImmediate(!v);
          setError('');
          setEqual(true);
          if (v) setParts([{ key: 0, due: date, amount }]);
          else if (parts[0].due && parts[0].due <= today) setDate(parts[0].due);
        }}
        text={direction === 'OUT' ? 'Lançamento a pagar' : 'Lançamento a receber'}
      />
      {futureHint && <p className="text-xs text-muted-foreground">{futureHint}</p>}
    </div>
  );
  const amountField = (
    <Lockable locked={!canSetAmount}>
      <MoneyField
        label={
          dealOpen
            ? 'Valor do ' + verb.toLowerCase()
            : settle
              ? 'Valor da baixa'
              : scheduled && !whole
                ? 'Saldo da parcela'
                : row?.realized
                  ? 'Valor cobrado'
                  : 'Valor total'
        }
        required
        value={amount}
        onChange={changeAmount}
        hint={
          !canSetAmount
            ? planned
              ? 'Para mudar o total ou as parcelas, use “Reparcelar”, na aba Parcelas.'
              : scheduled
                ? 'Definido pelo título e pelas baixas. Para redividir, use a aba Parcelas.'
                : row?.settlement_id
                  ? 'Para corrigir o valor, estorne a baixa e registre outra.'
                  : 'Vem da venda e acompanha ela.'
            : max !== undefined
              ? (dealOpen ? 'Em aberto ' : 'Disponível ') +
                formatBRL(max) +
                (dealOpen && dealOpen.installments > 1 ? '. Quita primeiro as parcelas mais antigas.' : '')
              : undefined
        }
      />
    </Lockable>
  );
  const dateField = (
    <Lockable locked={planned}>
      <DateField
        label={
          row?.status === 'reversal'
            ? 'Data do estorno'
            : immediate
              ? 'Data do ' + verb.toLowerCase()
              : planning || planned
                ? 'Primeiro vencimento'
                : 'Data de vencimento'
        }
        required
        value={planning ? parts[0].due : date}
        max={immediate ? today : undefined}
        onChange={changeDate}
        hint={planned ? 'Os vencimentos mudam na aba Parcelas.' : undefined}
      />
    </Lockable>
  );
  const competenceField = (
    <Lockable locked={!canSetCompetence}>
      <DateField
        label="Competência"
        required={canSetCompetence}
        value={competence}
        onChange={setCompetence}
        hint={
          canSetCompetence
            ? 'A que mês o fato pertence. Conta de julho paga em agosto pertence a julho.'
            : 'Definida pela venda e acompanha ela.'
        }
      />
    </Lockable>
  );
  const accountField = (
    <SelectField
      label="Conta"
      value={account}
      options={fieldOptions('account', account)}
      onChange={changePayment(setAccount)}
      required={!missingDetails || Boolean(row?.account_id)}
    />
  );
  const categoryField = (
    <SelectField
      label="Categoria"
      required
      value={category}
      options={fieldOptions('category', category)}
      onChange={setCategory}
    />
  );
  const classificationFields = (
    <>
      <SelectField label="Plano de conta" value={chart} options={optional('chart', chart)} onChange={setChart} />
      <SelectField label="Centro de custo" value={center} options={optional('cost_center', center)} onChange={setCenter} />
    </>
  );
  const feeFields = canCharge && (
    <FeeFields
      draft={feeDraft}
      onChange={(next) => {
        setFee(next);
        setError('');
      }}
      brands={brands}
      fee={fee}
      installments={planning ? parts.length : undefined}
    />
  );
  const cardLine = activity.data?.adjustments.find((line) => line.brand_id);
  const documentSection = (
    <Section
      eyebrow="Comprovação"
      title="Documento relacionado"
      icon={FileCheck2}
      hint={
        settle && row?.document
          ? 'O documento do título já acompanha a baixa. Informe outro só se a baixa tiver o seu.'
          : 'Nota, recibo ou comprovante que justifica este lançamento.'
      }
      action={
        <Toggle
          label="Relacionar documento"
          value={Boolean(document)}
          bare
          onChange={(v) => setDocument(v ? (initialDocument ?? documentDraft()) : null)}
        />
      }
    >
      {document ? (
        <DocumentFields
          value={document}
          onChange={setDocument}
          types={fieldOptions('document_type', document.type_id).filter((o) => o.value)}
        />
      ) : (
        <Empty>
          {readOnly ? 'Nenhum documento informado.' : 'Ative a opção acima para informar os dados do documento.'}
        </Empty>
      )}
      {!editing && (
        <div className="mt-4 border-t border-border pt-4">
          <FilePicker onChange={setFiles} disabled={busy} />
          {files.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm text-money-sale">
              {files.map((f, i) => (
                <li key={i}>{f.name}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Section>
  );
  const textFields = (
    <>
      <div className="col-span-full">
        <TextField
          required
          label="Descrição"
          placeholder="Identifique o lançamento"
          value={description}
          maxLength={240}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="col-span-full">
        <TextAreaField
          label="Observações"
          placeholder="Ex.: entrada de 50%, sinal, restante na entrega"
          rows={2}
          maxLength={2000}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </>
  );

  return (
    <TransactionWindow
      title={title}
      section={dealOpen ? verb : settle ? 'Baixa' : readOnly ? 'Consulta' : editing ? 'Edição' : 'Novo lançamento'}
      badge={
        editing && row ? (
          <>
            <Tag tone={statusTone[row.status]}>{row.status === 'pending' ? 'Em aberto' : states[row.status]}</Tag>
            {readOnly && <Tag>Somente leitura</Tag>}
          </>
        ) : undefined
      }
      subtitle={[context ?? (settle ? row?.description : undefined), parcel, instruction].filter(Boolean).join(' · ')}
      onClose={onClose}
      busy={busy}
    >
      {editing && row && (
        <>
          <TransactionBanners row={row} data={data} activity={activity} />
          <TransactionTabs
            row={row}
            data={data}
            activity={activity}
            party={party}
            userLinked={linkedUser}
            embedded={Boolean(order || deal)}
            tab={tab}
            visitedFiles={visitedFiles}
            onTabChange={selectTab}
            busy={busy}
            readOnly={readOnly}
            dirty={Boolean(hasEdits)}
            onSaved={() => onSaved()}
            onAdjusted={adjusted}
          />
        </>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onInvalidCapture={(e) => {
          if (tab === 'details') return;
          const input = e.target as HTMLInputElement;
          setTab('details');
          if (input.form?.querySelector('input:invalid, textarea:invalid') === input)
            requestAnimationFrame(() => input.focus());
        }}
        className={tab === 'details' ? 'flex min-h-0 flex-1 flex-col' : 'shrink-0'}
      >
        <TransactionBody hidden={tab !== 'details'}>
          <fieldset disabled={readOnly || busy} className="min-w-0 space-y-4">
            {settle ? (
              <Section
                eyebrow="Liquidação"
                title={dealOpen ? 'Dados do ' + verb.toLowerCase() : 'Dados da baixa'}
                icon={CircleDollarSign}
                hint="Valor, data, conta e forma de pagamento da movimentação em caixa."
              >
                <div className={fieldGrid}>
                  {amountField}
                  {dateField}
                  {methodField}
                  {accountField}
                  {feeFields}
                </div>
              </Section>
            ) : editing ? (
              <>
                <Section
                  eyebrow="Movimentação"
                  title="Operação e valores"
                  icon={CircleDollarSign}
                  hint="Natureza do lançamento, situação financeira e composição do valor."
                >
                  <div className={fieldGrid}>
                    {typeField}
                    {methodField}
                    {futureField}
                    {amountField}
                    {row?.realized && row.gross_amount !== row.amount && (
                      <Lockable locked>
                        <MoneyField
                          label={row.direction === 'IN' ? 'Líquido recebido' : 'Líquido pago'}
                          value={moneyInputValue(row.amount)}
                          onChange={() => {}}
                          hint="Valor cobrado menos os descontos da aba Acréscimos e descontos."
                        />
                      </Lockable>
                    )}
                  </div>
                </Section>
                {cardLine && (
                  <Section
                    eyebrow="Recebimento em cartão"
                    title="Bandeira"
                    icon={CreditCard}
                    hint="Registrada na baixa. Para trocar, remova a taxa na aba Acréscimos e descontos."
                  >
                    <dl className={'grid gap-4 sm:grid-cols-3'}>
                      <Info label="Bandeira">{data.brands.find((b) => b.id === cardLine.brand_id)?.name}</Info>
                      <Info label="Parcelamento no cartão">{cardLine.card_installments}x</Info>
                      <Info label="Taxa aplicada">
                        {formatBRL(cardLine.amount)}
                        {cardLine.mode === 'percent' ? ` (${formatPercent(cardLine.informed)})` : ' (corrigida à mão)'}
                      </Info>
                    </dl>
                  </Section>
                )}
                <Section
                  eyebrow="Organização financeira"
                  title="Classificação"
                  icon={Tags}
                  hint="Conta movimentada, categoria, plano de conta e centro de custo."
                >
                  <div className={fieldPairs}>
                    {accountField}
                    {categoryField}
                    {classificationFields}
                  </div>
                </Section>
                <Section
                  eyebrow="Agenda e identificação"
                  title="Datas e descrições"
                  icon={CalendarClock}
                  hint={
                    whole
                      ? 'As alterações valem para todas as parcelas deste lançamento.'
                      : 'Vencimento ou pagamento, competência gerencial e textos de identificação.'
                  }
                >
                  <div className={fieldPairs}>
                    {dateField}
                    {competenceField}
                    {textFields}
                  </div>
                </Section>
              </>
            ) : (
              <Section
                eyebrow="Etapa principal"
                title="Movimentação e classificação"
                icon={CircleDollarSign}
                hint="Informe natureza, valor, vencimento e classificação do lançamento."
              >
                <div className={fieldGrid}>
                  {typeField}
                  {methodField}
                  {futureField}
                  {amountField}
                  {dateField}
                  {competenceField}
                  {accountField}
                  {feeFields}
                  {categoryField}
                  {classificationFields}
                  {textFields}
                  {immediate ? (
                    <p className="col-span-full border border-dashed border-border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                      Ative “Lançamento futuro” para habilitar o parcelamento.
                    </p>
                  ) : (
                    <InstallmentPlan
                      parts={parts}
                      total={total}
                      equal={equal}
                      net={fee.discount ? fee.net : undefined}
                      onEqualChange={(v) => {
                        setEqual(v);
                        if (v) setParts(split(parts, total));
                      }}
                      onChange={(next) => setParts(equal ? split(next, total) : next)}
                    />
                  )}
                </div>
              </Section>
            )}
            {documentSection}
            <Section
              icon={UserRound}
              eyebrow="Contraparte"
              title="Pagador ou recebedor"
              hint={
                settle
                  ? 'O cadastro vem do título. Informe o usuário se foi ele quem pagou ou recebeu.'
                  : editing
                    ? 'Identificação de quem realizou ou recebeu o pagamento.'
                    : 'Use um cadastro existente ou informe manualmente quem participa da movimentação.'
              }
            >
              {!settle && (
                <Counterparty
                  party={party}
                  onChange={setParty}
                  readOnly={readOnly}
                  recorded={initialParty ? null : (row?.party ?? linked?.origin)}
                />
              )}
              {separateUser && !userIsParty && (
                <div className={'grid gap-4 sm:grid-cols-2' + (settle ? '' : ' mt-4 border-t border-border pt-4')}>
                  <SelectorField
                    label="Usuário vinculado"
                    placeholder="Selecionar usuário"
                    hint="Somente se um usuário pagou ou recebeu."
                    value={payer?.name}
                    onClear={() => setPayer(null)}
                  >
                    {(close) => <UserSelect selected={payer} onSelect={setPayer} onClose={close} />}
                  </SelectorField>
                </div>
              )}
            </Section>
          </fieldset>
        </TransactionBody>
        <TransactionFooter error={error}>
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            {readOnly ? 'Fechar' : 'Cancelar'}
          </Button>
          {!readOnly && (
            <Button type="submit" loading={busy}>
              {!busy && !editing && <Save className="size-4" aria-hidden />}
              {editing ? 'Salvar alterações' : settle && !dealOpen ? 'Confirmar baixa' : 'Registrar'}
            </Button>
          )}
        </TransactionFooter>
      </form>
      {question && (
        <Modal
          title={
            question === 'replace'
              ? 'Substituir lançamento?'
              : question === 'overdue'
                ? 'Lançamento com vencimento vencido'
                : 'Aplicar nas outras parcelas?'
          }
          alertDescriptionId="save-question"
          onClose={() => ask(null)}
        >
          <div id="save-question" className="space-y-4 text-sm text-slate-300">
            {question === 'overdue' ? (
              <p>
                {parts.length > 1 ? 'Uma ou mais parcelas têm vencimento no passado.' : 'A data informada já passou.'} O
                lançamento será registrado em aberto, já vencido. Deseja continuar?
              </p>
            ) : question === 'category' ? (
              <p>
                Você alterou {new Intl.ListFormat('pt-BR').format(reclassified)}. Aplicar a mesma mudança{' '}
                {siblings === 1
                  ? 'na outra parcela em aberto'
                  : ['nas outras', siblings, 'parcelas em aberto'].filter(Boolean).join(' ')}{' '}
                deste lançamento? As já pagas ficam como estão.
              </p>
            ) : (
              row && (
                <>
                  <p>
                    {row.realized
                      ? 'O pagamento original será estornado e um novo movimento será registrado.'
                      : 'O título pendente será cancelado e outro será registrado.'}{' '}
                    Os anexos e o histórico serão preservados.
                  </p>
                  <dl className={infoGrid}>
                    <Info label="Antes">
                      {row.direction === 'OUT' ? 'Despesa' : 'Receita'} · {formatBRL(initialAmount)}
                    </Info>
                    <Info label="Depois">
                      {direction === 'OUT' ? 'Despesa' : 'Receita'} · {formatBRL(parseMoneyInput(amount))}
                    </Info>
                  </dl>
                </>
              )
            )}
          </div>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => ask(null)}>
              Voltar
            </Button>
            {question === 'category' ? (
              <>
                <Button variant="secondary" onClick={() => void submit({ category: false })}>
                  Só nesta
                </Button>
                <Button onClick={() => void submit({ category: true })}>
                  Aplicar em todas{siblings ? ` (${siblings + 1})` : ''}
                </Button>
              </>
            ) : question === 'overdue' ? (
              <Button onClick={() => void submit({ overdue: true })}>Registrar mesmo assim</Button>
            ) : (
              <Button onClick={() => void submit({ replace: true })}>Confirmar</Button>
            )}
          </div>
        </Modal>
      )}
    </TransactionWindow>
  );
}
