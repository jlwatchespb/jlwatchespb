'use server';

import { z } from 'zod';
import { actionSession, NOT_AUTHENTICATED } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { documentsBucket, fileTypes, maxFileSize, type DocumentInfo, type DocumentParent } from '@/lib/domain/finance';

const uuid = z.string().uuid();
const parentSchema = z.union([
  z.object({ purchase_id: uuid }).strict(),
  z.object({ entry_id: uuid }).strict(),
  z.object({ movement_id: uuid }).strict(),
]);

export async function documents(parent: DocumentParent) {
  const session = await actionSession();
  if (!session) throw new Error(NOT_AUTHENTICATED);
  const { data, error } = await session.supabase
    .from('finance_document_list')
    .select('*')
    .match(parentSchema.parse(parent))
    .order('created_at', { ascending: false });
  if (error) throw new Error('Falha ao consultar anexos.');
  return data as DocumentInfo[];
}

export async function prepareDocument(parent: DocumentParent) {
  const session = await actionSession();
  const admin = createAdminClient();
  if (!session || !admin) throw new Error('Acesso indisponível.');
  const link = parentSchema.parse(parent);
  const [table, id] =
    'purchase_id' in link
      ? ['purchases', link.purchase_id]
      : 'entry_id' in link
        ? ['finance_entries', link.entry_id]
        : ['cash_movements', link.movement_id];
  const { data: owner } = await session.supabase.from(table).select('id').eq('id', id).single();
  if (!owner) throw new Error('Registro indisponível.');
  const path = session.user.id + '/' + id + '/' + crypto.randomUUID();
  const { data, error } = await admin.storage.from(documentsBucket).createSignedUploadUrl(path);
  if (error) throw new Error('Não foi possível preparar o envio.');
  return { path, token: data.token };
}

export async function finishDocument(parent: DocumentParent, path: string, name: string, description: string) {
  const session = await actionSession();
  const admin = createAdminClient();
  if (!session || !admin) throw new Error(NOT_AUTHENTICATED);
  const link = parentSchema.parse(parent);
  const file = path.split('/').at(-1);
  if (!uuid.safeParse(file).success || path !== session.user.id + '/' + Object.values(link)[0] + '/' + file)
    throw new Error('Arquivo inválido.');
  const bucket = admin.storage.from(documentsBucket);
  const { data: info } = await bucket.info(path);
  const size = Number(info?.metadata?.size ?? info?.size);
  const mime = String(info?.metadata?.mimetype ?? info?.contentType);
  if (!fileTypes.includes(mime) || !(size > 0 && size <= maxFileSize)) {
    if (info) await bucket.remove([path]);
    return { error: 'Envie PDF, JPG, PNG ou WebP de até 10 MB.' };
  }
  const { error } = await admin.from('finance_documents').insert({
    ...link,
    user_id: session.user.id,
    path,
    mime,
    size,
    name: name.slice(0, 255),
    description: description.trim().slice(0, 500),
  });
  if (error && error.code !== '23505') {
    await bucket.remove([path]);
    return { error: error.code === 'P0001' ? error.message : 'Não foi possível vincular o arquivo.' };
  }
  return { error: null };
}

export async function accessDocument(id: string, operation: 'view' | 'download' | 'delete') {
  const session = await actionSession();
  const admin = createAdminClient();
  if (!session || !admin) throw new Error(NOT_AUTHENTICATED);
  const { data } = await session.supabase.from('finance_documents').select('path,name').eq('id', uuid.parse(id)).single();
  if (!data) throw new Error('Anexo indisponível.');
  const bucket = admin.storage.from(documentsBucket);
  if (operation === 'delete') {
    const { error } = await bucket.remove([data.path]);
    if (error) throw new Error('Falha ao excluir o arquivo.');
    const removed = await admin.from('finance_documents').delete().eq('id', id);
    if (removed.error) throw new Error('Falha ao excluir o anexo.');
    return null;
  }
  const signed = await bucket.createSignedUrl(data.path, 600, operation === 'download' ? { download: data.name } : {});
  if (signed.error) throw new Error('Não foi possível abrir o arquivo.');
  return signed.data.signedUrl;
}
