'use client';
// Aba Imagens da mercadoria. A primeira é a principal: é ela que aparece na lista do estoque.
import { useState } from 'react';
import { ImageOff, ImagePlus, Star, Trash2 } from 'lucide-react';
import { changeItemPhotosAction } from '@/app/actions/items';
import { MAX_PHOTOS, type PhotoChange } from '@/lib/domain/item-photos';
import { shrinkImage } from '@/lib/shrink-image';
import { createClient } from '@/lib/supabase/client';
import { Button, Spinner } from '@/components/ui/button';
import { Alert } from '@/components/ui/layout';
import { Modal } from '@/components/ui/modal';
import { useDialog } from '@/components/ui/responsive-dialog';

const storage = () => createClient().storage.from('item-photos');

/** Caminho do arquivo enviado; null = não deu para enviar. */
export async function uploadItemPhoto(file: File): Promise<string | null> {
  try {
    const blob = await shrinkImage(file);
    if (!/^image\/(jpeg|png|webp)$/.test(blob.type)) return null; // o navegador não abriu o arquivo (ex.: HEIC)
    const path = `loja/${crypto.randomUUID()}.jpg`;
    const { error } = await storage().upload(path, blob, { contentType: blob.type, upsert: false });
    return error ? null : path;
  } catch {
    return null;
  }
}

export const photosNotSent = (count: number) => (count === 1 ? 'Uma imagem não foi enviada.' : `${count} imagens não foram enviadas.`) + ' Use fotos JPG, PNG ou WebP.';

export interface ItemImage {
  key: string;
  url: string | null;
}

export function ImagesField({
  images,
  editable = true,
  progress,
  onAdd,
  onRemove,
  onCover,
}: {
  images: ItemImage[];
  editable?: boolean;
  /** Texto do que está sendo gravado; trava as ações. */
  progress?: string | null;
  onAdd: (files: File[]) => void;
  onRemove: (key: string) => void;
  onCover: (key: string) => void;
}) {
  const [viewing, setViewing] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const room = MAX_PHOTOS - images.length;
  const add = (list: FileList | null) => {
    const files = [...(list ?? [])].filter((f) => f.type.startsWith('image/')).slice(0, room);
    if (files.length && !progress) onAdd(files);
  };
  const viewed = images.find((i) => i.key === viewing);

  if (!editable && images.length === 0) return <p className="py-6 text-center text-base text-slate-400">Nenhuma imagem cadastrada.</p>;
  return (
    <div aria-busy={!!progress} className="space-y-3">
      {editable ? (
        <p className="text-sm text-slate-400">A imagem principal é a que aparece na lista do estoque. Até {MAX_PHOTOS} imagens.</p>
      ) : null}
      <ul aria-label="Imagens da mercadoria" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {images.map((image, i) => (
          <li key={image.key} className="overflow-hidden rounded-2xl border border-white/10 bg-white/3">
            <button type="button" aria-label={`Ver imagem ${i + 1}`} disabled={!image.url} onClick={() => setViewing(image.key)} className="grid aspect-square w-full place-items-center overflow-hidden">
              {image.url ? (
                // eslint-disable-next-line @next/next/no-img-element -- foto local/assinada, sem otimização de imagem
                <img src={image.url} alt={`Imagem ${i + 1} da mercadoria`} className="size-full object-cover" />
              ) : (
                <ImageOff className="size-8 text-slate-500" aria-hidden />
              )}
            </button>
            {editable || i === 0 ? (
              <div className="flex min-h-12 items-center justify-between gap-1 px-1.5">
                {i === 0 ? (
                  <span className="flex items-center gap-1.5 px-1.5 text-sm font-semibold text-amber-300">
                    <Star className="size-4 fill-current" aria-hidden /> Principal
                  </span>
                ) : (
                  <button type="button" disabled={!!progress} onClick={() => onCover(image.key)} className="min-h-11 rounded-lg px-1.5 text-left text-sm font-medium text-slate-300 hover:bg-white/10 disabled:opacity-50">
                    Tornar principal
                  </button>
                )}
                {editable ? (
                  <button type="button" disabled={!!progress} aria-label={`Remover imagem ${i + 1}`} onClick={() => onRemove(image.key)} className="grid size-11 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-white/10 hover:text-rose-300 disabled:opacity-50">
                    <Trash2 className="size-5" aria-hidden />
                  </button>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
        {editable && room > 0 ? (
          <li>
            <label
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                add(e.dataTransfer.files);
              }}
              className={`flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed p-3 text-center text-base font-semibold focus-within:outline-2 focus-within:outline-white ${over ? 'border-white bg-white/10' : 'border-white/25 bg-white/3 hover:bg-white/8'} ${progress ? 'pointer-events-none' : ''}`}
            >
              {progress ? <Spinner /> : <ImagePlus className="size-8 text-slate-300" aria-hidden />}
              <span role={progress ? 'status' : undefined}>{progress ?? 'Adicionar imagens'}</span>
              <input
                type="file"
                accept="image/*"
                multiple
                disabled={!!progress}
                className="sr-only"
                onChange={(e) => {
                  add(e.target.files);
                  e.target.value = ''; // escolher de novo o mesmo arquivo precisa funcionar
                }}
              />
            </label>
          </li>
        ) : null}
      </ul>
      {viewed?.url ? (
        <Modal title={`Imagem ${images.indexOf(viewed) + 1} de ${images.length}`} wide onClose={() => setViewing(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element -- foto local/assinada, sem otimização de imagem */}
          <img src={viewed.url} alt="Imagem ampliada" className="max-h-[70dvh] max-w-full rounded-xl object-contain" />
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" onClick={() => setViewing(null)}>Fechar</Button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}

/** Mercadoria já cadastrada: cada mudança é gravada na hora. */
export function ItemImagesPanel({ itemId, images, editable }: { itemId: string; images: ItemImage[]; editable: boolean }) {
  const dialog = useDialog();
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const change = async (what: PhotoChange) => {
    const res = await changeItemPhotosAction(itemId, what).catch(() => ({ ok: false as const, error: 'Sem conexão. Tente de novo.' }));
    if (res.ok) dialog.refresh();
    else setError(res.error);
    return res.ok;
  };
  const run = async (text: string, work: () => Promise<void>) => {
    if (progress) return;
    setError(null);
    setProgress(text);
    await work().finally(() => setProgress(null));
  };

  const add = (files: File[]) =>
    run('Enviando…', async () => {
      const paths: string[] = [];
      for (const [i, file] of files.entries()) {
        if (files.length > 1) setProgress(`Enviando ${i + 1} de ${files.length}…`);
        const path = await uploadItemPhoto(file);
        if (path) paths.push(path);
      }
      // Arquivo que não entrou no cadastro não fica sobrando no armazenamento
      if (paths.length && !(await change({ add: paths }))) return void (await storage().remove(paths).catch(() => null));
      if (paths.length < files.length) setError(photosNotSent(files.length - paths.length));
    });
  const remove = (path: string) =>
    run('Removendo…', async () => {
      if (await change({ remove: path })) await storage().remove([path]).catch(() => null);
    });

  return (
    <div className="space-y-3">
      <ImagesField images={images} editable={editable} progress={progress} onAdd={add} onRemove={remove} onCover={(path) => run('Salvando…', async () => void (await change({ cover: path })))} />
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}
