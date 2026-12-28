// Sistema interno da JL Watches: a entrada é o login (com sessão ativa, o proxy leva direto para /app).
import { redirect } from 'next/navigation';

export default function RootPage() {
  redirect('/login');
}
