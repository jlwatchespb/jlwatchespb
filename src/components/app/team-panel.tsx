'use client';
// Tela Usuários: criar com senha provisória, trocar senha, desativar e reativar.
import { useAccountSave } from './use-account-save';
import { DialogFooter, useDialog } from '@/components/ui/responsive-dialog';
import { useState, useTransition } from 'react';
import { createMemberAction, resetMemberPasswordAction, setMemberActiveAction } from '@/app/actions/team';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/form';
import { Alert, Badge, Card } from '@/components/ui/layout';

export function NewMemberForm() {
  const { state, submit, pending } = useAccountSave(createMemberAction, (res) => res.memberId && `/app/usuarios/${res.memberId}`);
  return (
    <form id="account-form" onSubmit={submit} className="space-y-4">
      <TextField label="Nome" name="fullName" required maxLength={120} autoComplete="off" />
      <TextField label="E-mail" name="email" type="email" required inputMode="email" autoComplete="off" />
      <TextField
        label="Senha provisória"
        name="password"
        type="password"
        required
        minLength={8}
        autoComplete="new-password"
        hint="Mínimo 8 caracteres. A pessoa troca depois em Conta."
      />
      {state?.error ? <Alert>{state.error}</Alert> : null}
      {state?.success ? <Alert tone="success">{state.message}</Alert> : null}
      <DialogFooter>
        <Button type="submit" form="account-form" loading={pending}>
          {pending ? 'Salvando…' : 'Criar usuário'}
        </Button>
      </DialogFooter>
    </form>
  );
}

export interface MemberView {
  id: string;
  fullName: string;
  email: string;
  active: boolean;
  self: boolean;
}

export function MemberCard({ member }: { member: MemberView }) {
  const [pending, startTransition] = useTransition();
  const dialog = useDialog();
  const [panel, setPanel] = useState<'password' | 'deactivate' | null>(null);
  const [password, setPassword] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);

  const setActive = (active: boolean) =>
    startTransition(async () => {
      const res = await setMemberActiveAction(member.id, active);
      if (res.ok) dialog.onSaved(active ? 'Usuário ativado.' : 'Usuário desativado.', `/app/usuarios/${member.id}`);
      else setFeedback({ tone: 'error', text: res.error });
    });
  const savePassword = () =>
    startTransition(async () => {
      const res = await resetMemberPasswordAction(member.id, password);
      if (res.ok) {
        setPassword('');
        setPanel(null);
      }
      setFeedback(res.ok ? { tone: 'success', text: 'Senha alterada. Informe a nova senha à pessoa.' } : { tone: 'error', text: res.error });
    });

  return (
    <Card>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-white">
            {member.fullName}
            {member.self ? ' (você)' : ''}
          </p>
          <p className="truncate text-sm text-slate-400">{member.email}</p>
        </div>
        <Badge tone={member.active ? 'emerald' : 'rose'}>{member.active ? 'Ativo' : 'Desativado'}</Badge>
      </div>
      {!member.self ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {member.active ? (
            <>
              <Button variant="secondary" size="sm" onClick={() => setPanel(panel === 'password' ? null : 'password')}>
                Trocar senha
              </Button>
              <Button variant="danger" size="sm" onClick={() => setPanel(panel === 'deactivate' ? null : 'deactivate')}>
                Desativar
              </Button>
            </>
          ) : (
            <Button variant="secondary" size="sm" loading={pending} onClick={() => setActive(true)}>
              Ativar acesso
            </Button>
          )}
        </div>
      ) : null}
      {panel === 'password' ? (
        <form
          className="mt-4 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            savePassword();
          }}
        >
          <TextField
            label="Nova senha provisória"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            hint="Mínimo 8 caracteres"
          />
          <Button type="submit" size="sm" loading={pending}>
            Salvar senha
          </Button>
        </form>
      ) : null}
      {panel === 'deactivate' ? (
        <div className="mt-4 space-y-3 rounded-xl border border-rose-500/30 p-4">
          <p className="text-base text-slate-200">
            {member.fullName} perde o acesso na hora. As vendas e os recebimentos que registrou continuam no sistema.
          </p>
          <Button variant="danger" size="sm" loading={pending} onClick={() => setActive(false)}>
            Confirmar desativação
          </Button>
        </div>
      ) : null}
      {feedback ? (
        <div className="mt-3">
          <Alert tone={feedback.tone}>{feedback.text}</Alert>
        </div>
      ) : null}
    </Card>
  );
}
