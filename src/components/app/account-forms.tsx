'use client';
// Formulários da Conta: dados do perfil, alterar senha e sair.
import { useAccountSave } from './use-account-save';
import { DialogFooter } from '@/components/ui/responsive-dialog';
import { useTransition } from 'react';
import { LogOut } from 'lucide-react';
import { signOutAction, updatePasswordAction, updateProfileAction } from '@/app/auth/actions';
import { updateStoreAction } from '@/app/actions/team';
import { Alert } from '@/components/ui/layout';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/form';

export function ProfileForm({ fullName, phone }: { fullName: string; phone: string | null }) {
  const { state, submit, pending } = useAccountSave(updateProfileAction, () => '/app/conta/perfil');
  return (
    <form id="account-form" onSubmit={submit} className="space-y-4">
      <TextField label="Nome" name="fullName" required defaultValue={fullName} autoComplete="name" />
      <TextField label="Telefone" name="phone" type="tel" defaultValue={phone ?? ''} autoComplete="tel" />
      {state?.error ? <Alert>{state.error}</Alert> : null}
      {state?.success ? <Alert tone="success">{state.message}</Alert> : null}
      <DialogFooter><Button type="submit" form="account-form" loading={pending}>{pending ? 'Salvando…' : 'Salvar dados'}</Button></DialogFooter>
    </form>
  );
}

export function StoreForm({ name, document, address, phone }: { name: string; document: string | null; address: string | null; phone: string | null }) {
  const { state, submit, pending } = useAccountSave(updateStoreAction, () => '/app/conta/loja');
  return (
    <form id="account-form" onSubmit={submit} className="space-y-4">
      <TextField label="Nome da loja" name="name" required maxLength={120} defaultValue={name} autoComplete="organization" />
      <TextField label="CPF/CNPJ" name="document" defaultValue={document ?? ''} inputMode="numeric" />
      <TextField label="Endereço" name="address" maxLength={300} defaultValue={address ?? ''} autoComplete="street-address" />
      <TextField label="Telefone" name="phone" type="tel" defaultValue={phone ?? ''} autoComplete="tel" />
      {state?.error ? <Alert>{state.error}</Alert> : null}
      {state?.success ? <Alert tone="success">{state.message}</Alert> : null}
      <DialogFooter><Button type="submit" form="account-form" loading={pending}>{pending ? 'Salvando…' : 'Salvar dados da loja'}</Button></DialogFooter>
    </form>
  );
}

export function PasswordForm() {
  const { state, submit, pending } = useAccountSave(updatePasswordAction);
  return (
    <form id="account-form" onSubmit={submit} className="space-y-4">
      <TextField label="Nova senha" name="password" type="password" required minLength={8} autoComplete="new-password" hint="Mínimo 8 caracteres" />
      <TextField label="Repita a nova senha" name="confirm" type="password" required minLength={8} autoComplete="new-password" />
      {state?.error ? <Alert>{state.error}</Alert> : null}
      {state?.success ? <Alert tone="success">{state.message}</Alert> : null}
      <DialogFooter><Button type="submit" form="account-form" loading={pending}>{pending ? 'Salvando…' : 'Alterar senha'}</Button></DialogFooter>
    </form>
  );
}

/** Limpa estado local sensível antes de encerrar a sessão no servidor. */
export function clearLocalState() {
  try {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      Object.keys(storage)
        .filter((k) => k.startsWith('figo') || k.startsWith('sb-'))
        .forEach((k) => storage.removeItem(k));
    }
  } catch {
    // Navegador sem storage (modo privado restrito): nada a limpar
  }
}

export function LogoutButton() {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="danger"
      size="lg"
      className="w-full"
      loading={pending}
      onClick={() =>
        startTransition(async () => {
          clearLocalState();
          await signOutAction();
        })
      }
    >
      <LogOut className="h-5 w-5" aria-hidden /> Sair
    </Button>
  );
}
