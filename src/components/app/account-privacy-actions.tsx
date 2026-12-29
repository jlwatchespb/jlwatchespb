'use client';

import { useDialog, DialogFooter } from '@/components/ui/responsive-dialog';
import { Button } from '@/components/ui/button';
import { SelectField, TextAreaField } from '@/components/ui/form';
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
    <SelectField label="Categoria" value={category} onChange={setCategory} options={[{ value: 'bug', label: 'Problema no app' }, { value: 'suggestion', label: 'Sugestão' }, { value: 'other', label: 'Outro' }]} />
    <TextAreaField label="Descrição" required value={description} onChange={(e) => setDescription(e.target.value)} minLength={10} maxLength={2000} rows={4} />
    <p className="text-xs text-slate-400">Não inclua senha, token, dados de cartão ou chaves de API.</p>
    <DialogFooter><Button type="submit" form="feedback-form" loading={pending}>{pending ? 'Enviando…' : 'Enviar relato'}</Button></DialogFooter>
    {message ? <p role="status" className="text-sm text-slate-200">{message}</p> : null}
  </form>;
}
