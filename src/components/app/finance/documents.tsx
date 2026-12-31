'use client';

import { useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, FileText, ImageIcon, Paperclip, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { documents, prepareDocument, finishDocument, accessDocument } from '@/app/actions/finance-documents';
import { documentsBucket, fileTypes, maxFileSize, type DocumentParent, type DocumentInfo } from '@/lib/domain/finance';
import { createClient } from '@/lib/supabase/client';
import { Button, Spinner } from '@/components/ui/button';
import { TextField } from '@/components/ui/form';
import { Modal } from '@/components/ui/modal';
import { formatDate } from '@/lib/format';
import { Card, Empty, flatButton, Tag } from './transaction-layout';

export async function uploadDocuments(parent: DocumentParent, files: File[], description = '') {
  const bucket = createClient().storage.from(documentsBucket);
  for (const file of files) {
    if (!fileTypes.includes(file.type) || !file.size || file.size > maxFileSize)
      throw new Error('Use PDF, JPG, PNG ou WebP com até 10 MB.');
    const { path, token } = await prepareDocument(parent);
    const response = await bucket.uploadToSignedUrl(path, token, file, { contentType: file.type });
    if (response.error) throw new Error('Falha ao enviar ' + file.name);
    const { error } = await finishDocument(parent, path, file.name, description);
    if (error) throw new Error(error);
  }
}

function validFiles(files: File[]) {
  if (files.length <= 10 && files.every((f) => fileTypes.includes(f.type) && f.size > 0 && f.size <= maxFileSize))
    return true;
  toast.error('Selecione até 10 arquivos válidos de até 10 MB cada.');
  return false;
}

export function FilePicker({ onChange, disabled }: { onChange: (files: File[]) => void; disabled?: boolean }) {
  return (
    <label className="block space-y-2 text-sm text-slate-300">
      <span className="flex items-center gap-2">
        <Paperclip size={16} /> Anexar documentos
      </span>
      <input
        type="file"
        multiple
        disabled={disabled}
        accept={fileTypes.join(',')}
        className="block w-full min-w-0 text-sm file:mr-3 file:cursor-pointer file:rounded-xl file:bg-white/10 file:px-3 file:py-3 file:text-white"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (validFiles(files)) return onChange(files);
          e.target.value = '';
          onChange([]);
        }}
      />
      <span className="block text-xs text-slate-400">PDF, JPG, PNG ou WebP · até 10 arquivos de 10 MB por registro</span>
    </label>
  );
}

/** Anexos de um ou mais registros. O envio vai para o primeiro. */
function useDocuments(parents: DocumentParent[]) {
  const [rows, setRows] = useState<DocumentInfo[]>();
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<DocumentInfo>();
  const [version, setVersion] = useState(0);
  const [error, setError] = useState(false);
  const key = JSON.stringify(parents);
  const reload = () => setVersion((v) => v + 1);
  useEffect(() => {
    let current = true;
    Promise.all((JSON.parse(key) as DocumentParent[]).map(documents))
      .then((lists) => {
        if (!current) return;
        setRows(lists.flat().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)));
        setError(false);
      })
      .catch(() => {
        if (current) setError(true);
      });
    return () => {
      current = false;
    };
  }, [key, version]);
  async function send(files: File[], description?: string) {
    setBusy(true);
    try {
      await uploadDocuments(parents[0], files, description);
      toast.success('Anexos enviados.');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Falha no envio.');
    } finally {
      setBusy(false);
      reload();
    }
  }
  async function act(row: DocumentInfo, operation: 'view' | 'download' | 'delete') {
    setBusy(true);
    const win = operation === 'view' ? window.open('about:blank', '_blank') : null;
    if (win) win.opener = null;
    try {
      const url = await accessDocument(row.id, operation);
      if (url) {
        if (win) win.location.href = url;
        else window.location.assign(url);
      } else {
        setRemoving(undefined);
        reload();
        toast.success('Anexo excluído.');
      }
    } catch {
      win?.close();
      toast.error('Não foi possível acessar o anexo.');
    } finally {
      setBusy(false);
    }
  }
  const dialog = removing && (
    <Modal title="Excluir anexo?" alertDescriptionId="remove-file" busy={busy} onClose={() => setRemoving(undefined)}>
      <p id="remove-file" className="wrap-anywhere">
        O arquivo {removing.name} será excluído definitivamente.
      </p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => setRemoving(undefined)}>
          Cancelar
        </Button>
        <Button variant="danger" loading={busy} onClick={() => act(removing, 'delete')}>
          Excluir
        </Button>
      </div>
    </Modal>
  );
  return { rows, error, busy, version, reload, send, act, remove: setRemoving, dialog };
}

/** Aba Anexos da transação, como no ERP Oficina: o arquivo escolhido é enviado na hora. */
export function TransactionFiles({ parents }: { parents: DocumentParent[] }) {
  const { rows, error, busy, reload, send, act, remove, dialog } = useDocuments(parents);
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Card icon={Paperclip} title="Anexos da transação" action={rows && <Tag>{rows.length}</Tag>}>
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-2xl space-y-1 text-xs leading-relaxed text-muted-foreground">
            <p>Adicione comprovantes, documentos ou imagens relacionados a este lançamento.</p>
            <p>PDF, JPG, PNG ou WebP · até 10 arquivos de 10 MB por registro</p>
            <p className="font-medium text-amber-300">
              Anexos são salvos imediatamente e não são desfeitos pelo botão Cancelar.
            </p>
          </div>
          <input
            ref={input}
            type="file"
            multiple
            hidden
            aria-label="Arquivos para anexar"
            accept={fileTypes.join(',')}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length && validFiles(files)) void send(files);
            }}
          />
          <button type="button" className={flatButton} disabled={busy} onClick={() => input.current?.click()}>
            {busy ? <Spinner /> : <Upload className="size-4" aria-hidden />}
            Adicionar anexo
          </button>
        </div>
      </Card>
      <Card icon={FileText} title="Arquivos">
        {error ? (
          <Empty>
            <p role="alert" className="mb-3">
              Falha ao consultar os anexos.
            </p>
            <button type="button" className={flatButton} onClick={reload}>
              Tentar novamente
            </button>
          </Empty>
        ) : !rows ? (
          <p role="status" className="py-10 text-center text-sm text-muted-foreground">
            Carregando anexos…
          </p>
        ) : rows.length === 0 ? (
          <Empty>Nenhum anexo adicionado nesta transação.</Empty>
        ) : (
          <ul className="divide-y divide-border border border-border">
            {rows.map((row) => {
              const Icon = /\.(jpe?g|png|webp)$/i.test(row.name) ? ImageIcon : FileText;
              return (
                <li key={row.id} className="flex min-w-0 flex-col gap-3 p-3 sm:flex-row sm:items-center">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex size-12 shrink-0 items-center justify-center border border-border bg-muted/40">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium" title={row.name}>
                        {row.name}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[Math.ceil(row.size / 1024) + ' KB', formatDate(row.created_at.slice(0, 10)), row.author]
                          .filter(Boolean)
                          .join(' • ')}
                      </p>
                      {row.description && <p className="truncate text-xs text-muted-foreground">{row.description}</p>}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
                    <button type="button" className={flatButton} disabled={busy} onClick={() => act(row, 'view')}>
                      <ExternalLink className="size-4" aria-hidden />
                      Abrir
                    </button>
                    <button
                      type="button"
                      className={flatButton}
                      disabled={busy}
                      aria-label={'Baixar ' + row.name}
                      onClick={() => act(row, 'download')}
                    >
                      <Download className="size-4" aria-hidden />
                    </button>
                    <button
                      type="button"
                      className={flatButton}
                      disabled={busy}
                      aria-label={'Excluir ' + row.name}
                      onClick={() => remove(row)}
                    >
                      <Trash2 className="size-4 text-rose-300" aria-hidden />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      {dialog}
    </>
  );
}

export function Documents({ parent }: { parent: DocumentParent }) {
  const { rows, error, busy, version, reload, send, act, remove, dialog } = useDocuments([parent]);
  const [files, setFiles] = useState<File[]>([]);
  const [description, setDescription] = useState('');
  async function submit() {
    await send(files, description);
    setFiles([]);
    setDescription('');
  }
  return (
    <section className="min-w-0 space-y-4">
      <div className="space-y-3 rounded-2xl border border-dashed border-white/20 bg-white/[.025] p-4">
        <FilePicker key={version} disabled={busy} onChange={setFiles} />
        {files.length > 0 && (
          <>
            <TextField
              label="Descrição"
              value={description}
              maxLength={500}
              onChange={(e) => setDescription(e.target.value)}
            />
            <Button loading={busy} onClick={submit}>
              Enviar {files.length === 1 ? 'arquivo' : files.length + ' arquivos'}
            </Button>
          </>
        )}
      </div>
      {error ? (
        <p role="alert">
          Falha ao consultar documentos.{' '}
          <Button variant="subtle" onClick={reload}>
            Tentar novamente
          </Button>
        </p>
      ) : (
        rows?.length === 0 && <p className="text-sm text-slate-400">Nenhum documento anexado.</p>
      )}
      {rows?.map((row) => (
        <article key={row.id} className="flex min-w-0 items-center gap-2 border-b border-white/10 pb-3">
          <FileText className="hidden shrink-0 text-emerald-300 sm:block" size={20} />
          <div className="min-w-0 flex-1">
            <button
              type="button"
              className="min-h-11 max-w-full truncate text-left font-medium hover:underline"
              disabled={busy}
              onClick={() => act(row, 'view')}
            >
              {row.name}
            </button>
            {row.description && <p className="text-sm wrap-anywhere">{row.description}</p>}
            <p className="text-xs text-slate-400">
              {row.source ? row.source + ' · ' : ''}
              {row.author} · {formatDate(row.created_at.slice(0, 10))} · {Math.ceil(row.size / 1024)} KB
            </p>
          </div>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            aria-label={'Baixar ' + row.name}
            onClick={() => act(row, 'download')}
          >
            <Download size={17} />
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} aria-label={'Excluir ' + row.name} onClick={() => remove(row)}>
            <Trash2 className="text-rose-300" size={17} />
          </Button>
        </article>
      ))}
      {dialog}
    </section>
  );
}
