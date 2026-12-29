import { redirect } from 'next/navigation';

type Props = { params: Promise<{ id?: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export function legacySheet(path: string) {
  return async function Page({ params, searchParams }: Props) {
    const [{ id }, query] = await Promise.all([params, searchParams]);
    const section = path.startsWith('configuracoes/tipos/') ? 'configuracoes/tipos' : path.split('/')[0];
    const base = ['receber', 'vendas', 'trocas'].includes(section) ? '/app' : '/app/' + section;
    const inner = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (typeof value === 'string') inner.set(key, value);
    }
    const outer = new URLSearchParams({ ficha: '/app/' + path.replace('[id]', encodeURIComponent(id ?? '')) + (inner.size ? '?' + inner : '') });
    if (typeof query.filtro === 'string') outer.set('filtro', query.filtro);
    redirect(base + '?' + outer);
  };
}
