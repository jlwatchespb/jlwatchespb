'use client';
// Base dos seletores: um botão mostra o registro vinculado e abre uma janela com a lista. Um clique na lista escolhe e fecha.
// A janela segue o desenho dos seletores do ERP Oficina (customerSelect, fornecedorSelect, productSelect), com as cores do CRM.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  ArrowRight, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, ChevronsUpDown, Filter, LayoutGrid, List, Loader2, PackageSearch, Plus, Search, X, type LucideIcon,
} from 'lucide-react';
import { matchesSearch } from '@/lib/format';
import { Modal } from '@/components/ui/modal';
import { Select } from '@/components/ui/select';
import { CardIcon, ghostButton, outlineButton, Pill, primaryButton } from './parts';

/** Campo em forma de botão. `children` recebe a função que fecha a janela do seletor. */
export function SelectorField({
  label,
  placeholder,
  value,
  detail,
  hint,
  required,
  disabled,
  onClear,
  children,
}: {
  label: string;
  /** Texto do botão enquanto nada foi escolhido. */
  placeholder: string;
  value?: string | null;
  detail?: string | null;
  hint?: ReactNode;
  required?: boolean;
  disabled?: boolean;
  /** Sem ela, o registro pode ser trocado, mas não desvinculado. */
  onClear?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const clearable = Boolean(value && onClear);
  return (
    <div className="min-w-0 space-y-1.5">
      <span id={`${id}-label`} className="block text-sm font-medium text-slate-300">
        {label}
        {required ? <span className="text-emerald-400" aria-hidden> *</span> : null}
      </span>
      <div className="relative">
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="dialog"
          aria-labelledby={`${id}-label ${id}-value`}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onClick={() => setOpen(true)}
          className={`flex min-h-12 w-full min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-slate-900/80 py-1.5 pl-4 text-left text-base transition-colors hover:border-white/30 focus-visible:border-emerald-400 disabled:pointer-events-none disabled:opacity-70 ${clearable ? 'pr-14' : 'pr-4'}`}
        >
          <span id={`${id}-value`} className="min-w-0 flex-1">
            <span className={`block truncate ${value ? 'text-white' : 'text-slate-400'}`}>{value || placeholder}</span>
            {value && detail ? <span className="block truncate text-sm text-slate-400">{detail}</span> : null}
          </span>
          {clearable ? null : <ChevronsUpDown className="size-4 shrink-0 text-slate-400" aria-hidden />}
        </button>
        {clearable ? (
          <button
            type="button"
            disabled={disabled}
            aria-label={`Desvincular ${value}`}
            onClick={onClear}
            className="absolute inset-y-0 right-0.5 my-auto grid size-11 place-items-center rounded-xl text-slate-400 hover:text-white disabled:hidden [fieldset:disabled_&]:hidden"
          >
            <X className="size-5" aria-hidden />
          </button>
        ) : null}
      </div>
      {hint ? <p id={`${id}-hint`} className="text-sm text-slate-500">{hint}</p> : null}
      {open ? children(() => setOpen(false)) : null}
    </div>
  );
}

export type Loader<T> = () => Promise<{ ok: true; records: T[] } | { ok: false; error: string }>;

export interface Column<T> {
  head: string;
  className?: string;
  cell: (record: T) => ReactNode;
}

const LIMITS = ['20', '50', '100'].map((value) => ({ value, label: `${value}/pg` }));

/** Início do id, como nas transações. A mercadoria descrita na hora ainda não tem. */
const shortId = (id: string) => (/^[0-9a-f]{8}-/i.test(id) ? id.slice(0, 8).toUpperCase() : null);

export function RecordSelect<T extends { id: string; name: string }>({
  title,
  description,
  icon: Icon,
  cardIcon,
  photo,
  noun,
  placeholder,
  hint,
  source,
  selected,
  offered = () => true,
  terms,
  filter,
  badge,
  card,
  footer,
  columns,
  empty,
  create,
  onSelect,
  onClose,
}: {
  title: string;
  description: string;
  /** Ícone ao lado do título; a mercadoria não tem, como no ERP. */
  icon?: LucideIcon;
  cardIcon: (record: T) => LucideIcon;
  /** Presente quando o cartão mostra foto (mercadorias). */
  photo?: (record: T) => string | null | undefined;
  /** "Exibindo 3 de 40 clientes". */
  noun: string;
  placeholder: string;
  /** Segunda dica, ao lado da busca por ID. */
  hint: { code: string; text: string };
  /** Registros já carregados ou a função que os busca (precisa ser estável entre renderizações). */
  source: T[] | Loader<T>;
  selected?: T | null;
  /** Quais registros podem ser escolhidos; `searching` indica que há texto na busca. */
  offered?: (record: T, searching: boolean) => boolean;
  /** Textos em que a busca procura. */
  terms: (record: T) => Array<string | null | undefined>;
  filter?: { label: string; all: string; options: Array<{ value: string; label: string }>; test: (record: T, value: string) => boolean };
  badge?: (record: T) => ReactNode;
  card: (record: T) => ReactNode;
  /** Rodapé do cartão; sem ele, só "Selecionar". */
  footer?: (record: T) => { left?: ReactNode; right?: ReactNode };
  columns: Column<T>[];
  empty: { title: string; none: string; tryOther: string };
  create?: { label: string; form: (context: { query: string; records: T[]; cancel: () => void; choose: (record: T) => void }) => ReactNode };
  onSelect: (record: T) => void;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [chosenFilter, setFilter] = useState('');
  const [limit, setLimit] = useState('20');
  const [wantedPage, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeof source !== 'function') return;
    let live = true;
    source()
      .then((res) => {
        if (!live) return;
        if (res.ok) setLoaded(res.records);
        else setError(res.error);
      })
      .catch(() => live && setError('Sem conexão. Tente de novo.'));
    return () => {
      live = false;
    };
  }, [source, attempt]);

  const records = typeof source === 'function' ? loaded : source;
  const loading = !records && !error;
  // O escolhido pode ter sido criado agora e ainda não estar na lista recebida
  const all = records && selected && !records.some((r) => r.id === selected.id) ? [selected, ...records] : (records ?? []);
  const term = query.trim();
  const byId = /^#[0-9a-f]+$/i.test(term) ? term.slice(1).toLowerCase() : null;
  const results = all.filter(
    (r) =>
      (r.id === selected?.id || offered(r, !!term)) &&
      (byId ? r.id.toLowerCase().startsWith(byId) : matchesSearch(term, ...terms(r))) &&
      (!chosenFilter || !filter || filter.test(r, chosenFilter))
  );
  const pages = Math.ceil(results.length / Number(limit));
  const page = Math.min(wantedPage, Math.max(1, pages));
  const shown = results.slice((page - 1) * Number(limit), page * Number(limit));

  const goTo = (next: number) => {
    setPage(next);
    list.current?.scrollTo({ top: 0 });
  };
  const search = (value: string) => {
    setQuery(value);
    goTo(1);
  };
  const clear = () => {
    search('');
    input.current?.focus();
  };
  const choose = (record: T) => {
    onSelect(record);
    onClose();
  };

  const pageButton = (label: string, target: number, disabled: boolean, PageIcon: LucideIcon) => (
    <button type="button" className={`${outlineButton} h-8 w-8`} onClick={() => goTo(target)} disabled={disabled} aria-label={label} title={label}>
      <PageIcon className="size-4" aria-hidden />
    </button>
  );
  const viewButton = (mode: 'grid' | 'table', label: string, ViewIcon: LucideIcon) => (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={view === mode}
      onClick={() => setView(mode)}
      className={`${ghostButton} h-8 w-8 rounded-lg ${view === mode ? 'bg-secondary text-foreground shadow-xs' : ''}`}
    >
      <ViewIcon className="size-4" aria-hidden />
    </button>
  );
  const code = (text: string) => <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-foreground">{text}</code>;

  return (
    <Modal
      full
      title={title}
      onClose={onClose}
      className="record-select"
      renderHeader={(heading) => (
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {Icon ? (
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary shadow-2xs">
                <Icon className="size-5" aria-hidden />
              </div>
            ) : null}
            <div className="min-w-0">
              {heading}
              <p className="text-xs text-muted-foreground">{description}</p>
            </div>
          </div>
          {create ? (
            <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              {create.label}
            </button>
          ) : null}
        </div>
      )}
    >
      <div className="relative h-1 w-full shrink-0 overflow-hidden bg-muted">{loading ? <div className="absolute inset-0 animate-pulse bg-primary" /> : null}</div>

      <div className="shrink-0 border-b border-border/40 bg-card p-4">
        <div className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-start">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="relative w-full">
              <input
                ref={input}
                type="search"
                aria-label={placeholder}
                value={query}
                onChange={(e) => search(e.target.value)}
                placeholder={placeholder}
                autoComplete="off"
                className="h-9 w-full min-w-0 rounded-md border border-border bg-background py-1 pl-10 pr-10 text-base text-foreground shadow-xs outline-none! transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-primary/20 md:text-sm [&::-webkit-search-cancel-button]:hidden"
              />
              <button type="button" aria-label="Pesquisar" title="Pesquisar" onClick={() => input.current?.focus()} className={`${ghostButton} absolute left-1 top-1/2 h-8 w-8 -translate-y-1/2`}>
                <Search className="size-4 text-muted-foreground" aria-hidden />
              </button>
              {query ? (
                <button type="button" aria-label="Limpar busca" title="Limpar busca" onClick={clear} className={`${ghostButton} absolute right-1 top-1/2 h-8 w-8 -translate-y-1/2`}>
                  <X className="size-4 text-muted-foreground" aria-hidden />
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-0.5 text-[11px] text-muted-foreground">
              <span className="font-semibold text-primary">Dicas:</span>
              <span>{code('#3F2A9B1C')} ID exato</span>
              <span aria-hidden>•</span>
              <span>{code(hint.code)} {hint.text}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {filter ? (
              <Select
                label={filter.label}
                value={chosenFilter}
                onChange={(value) => {
                  setFilter(value);
                  goTo(1);
                }}
                options={[{ value: '', label: filter.all }, ...filter.options]}
                display={
                  <>
                    <Filter className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{filter.options.find((o) => o.value === chosenFilter)?.label ?? filter.all}</span>
                  </>
                }
                wrapperClass="max-sm:flex-1"
                className="h-9 w-full rounded-xl border border-border bg-card px-3 text-xs sm:w-40 [&>svg:last-child]:size-4 [&>svg:last-child]:opacity-50"
              />
            ) : null}
            <div role="group" aria-label="Visualização" className="flex items-center rounded-xl border border-border bg-muted/30 p-0.5">
              {viewButton('grid', 'Visualização em Cards', LayoutGrid)}
              {viewButton('table', 'Visualização em Tabela', List)}
            </div>
          </div>
        </div>
      </div>

      <div ref={list} className="min-h-0 w-full min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain bg-muted/10 p-4 sm:p-6">
        {loading ? (
          <div role="status" className="flex h-64 flex-col items-center justify-center gap-3 text-muted-foreground">
            <Loader2 className="size-8 animate-spin text-primary" aria-hidden />
            <span className="text-xs font-medium">Buscando {noun}...</span>
          </div>
        ) : shown.length === 0 ? (
          <div role={error ? 'alert' : 'status'} className="flex h-64 flex-col items-center justify-center space-y-3 rounded-2xl border border-dashed border-border/80 bg-card p-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
              <PackageSearch className="size-6" aria-hidden />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">{error ? 'Não foi possível carregar' : empty.title}</h3>
              <p className="max-w-sm text-xs text-muted-foreground">
                {error ??
                  (term
                    ? `Não encontramos resultados para "${term}". ${empty.tryOther}`
                    : chosenFilter
                      ? 'Nenhum registro atende ao filtro selecionado.'
                      : empty.none)}
              </p>
            </div>
            {error ? (
              <button type="button" className={`${outlineButton} h-8 px-3 text-xs`} onClick={() => { setError(null); setAttempt(attempt + 1); }}>
                Tentar novamente
              </button>
            ) : term ? (
              <button type="button" className={`${outlineButton} h-8 px-3 text-xs`} onClick={clear}>
                Limpar Pesquisa
              </button>
            ) : null}
          </div>
        ) : view === 'grid' ? (
          <ul aria-label={title} className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((record) => {
              const { left, right } = footer?.(record) ?? {};
              const current = record.id === selected?.id;
              const id = shortId(record.id);
              return (
                <li key={record.id} className="min-w-0">
                  <button
                    type="button"
                    aria-current={current || undefined}
                    onClick={() => choose(record)}
                    className={`group relative flex h-full w-full flex-col justify-between rounded-2xl border bg-card p-4 text-left transition-all hover:border-primary/50 hover:bg-accent/20 hover:shadow-md ${current ? 'border-primary/70' : 'border-border/60'}`}
                  >
                    <span className="block w-full space-y-3">
                      <span className="flex items-start justify-between gap-2">
                        <span className="flex items-center gap-2">
                          <CardIcon icon={cardIcon(record)} photoUrl={photo?.(record)} muted={!!photo} />
                          {id ? <Pill mono>ID #{id}</Pill> : null}
                        </span>
                        {badge?.(record)}
                      </span>
                      {card(record)}
                    </span>
                    <span className="mt-4 flex w-full items-center justify-between gap-2 border-t border-border/50 pt-3">
                      <span className="flex min-w-0 flex-wrap gap-1">{left}</span>
                      <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-primary">
                        {right ?? 'Selecionar'}
                        <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="overflow-hidden rounded-2xl border border-border/60 bg-card shadow-2xs">
            <div className="relative w-full overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-muted/50 text-left">
                  <tr className="border-b border-border">
                    <th className="h-10 w-16 whitespace-nowrap px-2 text-left align-middle font-medium max-sm:hidden">ID</th>
                    {columns.map((column) => (
                      <th key={column.head} className={`h-10 whitespace-nowrap px-2 align-middle font-medium ${column.className ?? ''}`}>{column.head}</th>
                    ))}
                    <th className="h-10 w-20 whitespace-nowrap px-2 text-center align-middle font-medium">Ação</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((record) => (
                    <tr
                      key={record.id}
                      onClick={() => choose(record)}
                      className={`cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-muted/40 ${record.id === selected?.id ? 'bg-primary/10' : ''}`}
                    >
                      <td className="whitespace-nowrap p-2 align-middle font-mono text-muted-foreground max-sm:hidden">{shortId(record.id) ? `#${shortId(record.id)}` : '—'}</td>
                      {columns.map((column) => (
                        <td key={column.head} className={`whitespace-nowrap p-2 align-middle ${column.className ?? ''}`}>{column.cell(record)}</td>
                      ))}
                      <td className="whitespace-nowrap p-2 text-center align-middle">
                        {/* O clique sobe para a linha */}
                        <button type="button" aria-label={`Selecionar ${record.name}`} className={`${ghostButton} h-7 px-2 text-xs text-primary hover:bg-primary/10`}>
                          Selecionar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      <footer className="shrink-0 border-t border-border/60 bg-muted/20 p-3 sm:p-4">
        <div className="flex w-full flex-wrap items-center justify-between gap-3">
          <p role="status" className="text-xs text-muted-foreground">
            Exibindo <strong className="text-foreground">{shown.length}</strong> de <strong className="text-foreground">{results.length}</strong> {noun}
          </p>
          <nav aria-label="Páginas" className="flex items-center gap-1 sm:gap-2">
            {pageButton('Primeira página', 1, page <= 1, ChevronsLeft)}
            {pageButton('Página anterior', page - 1, page <= 1, ChevronLeft)}
            <span className="px-2 text-xs font-semibold">Pág. {page} de {pages || 1}</span>
            {pageButton('Próxima página', page + 1, page >= pages, ChevronRight)}
            {pageButton('Última página', pages, page >= pages, ChevronsRight)}
          </nav>
          <div className="flex items-center gap-2">
            <span className="hidden text-xs text-muted-foreground sm:inline">Exibir:</span>
            <Select
              label="Registros por página"
              value={limit}
              options={LIMITS}
              onChange={(value) => {
                setLimit(value);
                goTo(1);
              }}
              className="h-8 w-20 gap-1! rounded-xl border border-border bg-background px-2.5 text-xs [&>svg:last-child]:size-4 [&>svg:last-child]:opacity-50"
            />
          </div>
        </div>
      </footer>

      {creating && create ? create.form({ query: byId ? '' : term, records: all, cancel: () => setCreating(false), choose }) : null}
    </Modal>
  );
}
