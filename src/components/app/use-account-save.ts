'use client';

import { useState, useTransition, type FormEvent } from 'react';
import type { AuthState } from '@/app/auth/actions';
import { useDialog } from '@/components/ui/responsive-dialog';

export function useAccountSave(action: (previous: AuthState | null, data: FormData) => Promise<AuthState>) {
  const dialog = useDialog();
  const [state, setState] = useState<AuthState | null>(null);
  const [pending, start] = useTransition();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    start(async () => {
      try {
        const result = await action(state, data);
        if (result.success) dialog.onSaved(result.message ?? 'Dados salvos.');
        else setState(result);
      } catch {
        setState({ error: 'Não foi possível salvar. Tente novamente.' });
      }
    });
  }
  return { submit, state, pending };
}
