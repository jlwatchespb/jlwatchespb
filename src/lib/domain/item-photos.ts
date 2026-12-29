// Imagens da mercadoria: items.photo_url é a principal e items.extra_photos guarda as demais, em ordem.

import type { SupabaseClient } from '@supabase/supabase-js';

export const MAX_PHOTOS = 12;

export type PhotoChange = { add: string[] } | { remove: string } | { cover: string };

const PATH = /^loja\/[0-9a-z-]{8,60}\.(jpg|png|webp)$/;

export function photoColumns(paths: string[]): { photo_url: string | null; extra_photos: string[] } {
  const [cover = null, ...rest] = paths;
  return { photo_url: cover, extra_photos: rest };
}

export const photoPaths = (row: { photo_url: string | null; extra_photos?: string[] | null }): string[] => [...(row.photo_url ? [row.photo_url] : []), ...(row.extra_photos ?? [])];

export function checkPhotos(paths: unknown): string | null {
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string' && PATH.test(p))) return 'Imagem inválida.';
  return paths.length > MAX_PHOTOS ? `Cada mercadoria aceita até ${MAX_PHOTOS} imagens.` : null;
}

export function applyPhotoChange(current: string[], change: PhotoChange): string[] {
  if ('add' in change) return [...new Set([...current, ...change.add])];
  if ('remove' in change) return current.filter((p) => p !== change.remove);
  return current.includes(change.cover) ? [change.cover, ...current.filter((p) => p !== change.cover)] : current;
}

export async function changeItemPhotos(supabase: SupabaseClient, userId: string, itemId: string, change: PhotoChange): Promise<{ ok: true } | { ok: false; error: string }> {
  if ('add' in change) {
    const invalid = checkPhotos(change.add);
    if (invalid) return { ok: false, error: invalid };
  }
  // Duas pessoas podem mexer nas imagens ao mesmo tempo: só grava por cima do que acabou de ler
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data: before, error } = await supabase.from('items').select('photo_url, extra_photos, status, updated_at').eq('id', itemId).maybeSingle();
    if (error) break;
    if (!before) return { ok: false, error: 'Mercadoria não encontrada.' };
    if (!['disponivel', 'reservado', 'em_preparacao'].includes(before.status)) return { ok: false, error: 'Mercadoria já vendida não pode ser alterada.' };
    const next = applyPhotoChange(photoPaths(before), change);
    if (next.length > MAX_PHOTOS) return { ok: false, error: `Cada mercadoria aceita até ${MAX_PHOTOS} imagens.` };
    const columns = photoColumns(next);
    const { data: saved, error: saveError } = await supabase.from('items').update(columns).eq('id', itemId).eq('updated_at', before.updated_at).select('id');
    if (saveError) break;
    if (saved.length === 0) continue;
    await supabase.from('audit_log').insert({
      user_id: userId, entity_name: 'items', entity_id: itemId, action_type: 'UPDATE_ITEM_PHOTOS', source: 'MANUAL_WEB',
      payload_before: photoColumns(photoPaths(before)), payload_after: columns,
    });
    return { ok: true };
  }
  return { ok: false, error: 'Não consegui salvar as imagens. Tente de novo.' };
}
