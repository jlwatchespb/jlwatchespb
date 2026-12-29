'use client';

import { useDialog, DialogFooter } from '@/components/ui/responsive-dialog';
import { Button } from '@/components/ui/button';
import { useState } from 'react';

export function StoreExport() {
  return <div className="space-y-4">
    <a href="/api/account/export" download className="inline-flex min-h-11 items-center rounded-xl bg-slate-700 px-4 font-medium text-white hover:bg-slate-600">Exportar dados da loja (JSON)</a>
    <p className="text-sm text-slate-400">O arquivo contém todos os clientes, itens, negócios e movimentações financeiras. Guarde-o em local seguro.</p>
  </div>;
}

export function FeedbackForm() {
  const dialog = useDialog();
  const [category, setCategory] = useState('bug');
  const [description, setDescription] = useState('');
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setMessage('');
    try {
      const response = await fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ category, description, route: window.location.pathname }) });
      const result = await response.json();
      setMessage(response.ok ? 'Relato enviado. Obrigado por avisar.' : result.error || 'Não foi possível enviar agora.');
      if (response.ok) dialog.onSaved('Relato enviado. Obrigado por avisar.');
    } catch { setMessage('Não foi possível conectar. Tente novamente.'); }
    finally { setPending(false); }
  }
  return <form id="feedback-form" onSubmit={submit} className="space-y-3">
    <label className="block text-sm">Categoria<select value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-600 bg-slate-900 p-3"><option value="bug">Problema no app</option><option value="suggestion">Sugestão</option><option value="other">Outro</option></select></label>
    <label className="block text-sm">Descrição<textarea value={description} onChange={(e) => setDescription(e.target.value)} minLength={10} maxLength={2000} required rows={4} className="mt-1 block w-full rounded-lg border border-slate-600 bg-slate-900 p-3" /></label>
    <p className="text-xs text-slate-400">Não inclua senha, token, dados de cartão ou chaves de API.</p>
    <DialogFooter><Button type="submit" form="feedback-form" loading={pending}>{pending ? 'Enviando…' : 'Enviar relato'}</Button></DialogFooter>
    {message ? <p role="status" className="text-sm text-slate-200">{message}</p> : null}
  </form>;
}
