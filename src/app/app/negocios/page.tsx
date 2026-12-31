import { redirect } from 'next/navigation';

export default async function LegacySalesPage({ searchParams }: { searchParams: Promise<{ ficha?: string }> }) {
  const { ficha } = await searchParams;
  redirect(typeof ficha === 'string' ? `/app/vendas?${new URLSearchParams({ ficha })}` : '/app/vendas');
}
