'use client';
// Configurações → Tipos de mercadoria: criar, renomear, escolher os campos de identificação e desativar.
import { useState, useTransition } from 'react';
import { saveItemTypeAction, setItemTypeActiveAction } from '@/app/actions/item-types';
import { ITEM_TYPE_FIELDS, type ItemType, type ItemTypeField } from '@/lib/domain/item-types';
import { DialogFooter, useDialog } from '@/components/ui/responsive-dialog';
import { Button, ButtonLink } from '@/components/ui/button';
import { TextField } from '@/components/ui/form';
import { Alert, Badge, Card } from '@/components/ui/layout';

const OFFLINE = 'Sem conexão. Atualize a tela e confira antes de tentar de novo.';

function TypeForm({ initial, submitLabel, onSaved }: { initial?: ItemType; submitLabel: string; onSaved: (name: string) => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [fields, setFields] = useState<ItemTypeField[]>(initial?.fields ?? []);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () =>
    startTransition(async () => {
      setError(null);
      try {
        const res = await saveItemTypeAction({ name, fields }, initial?.code);
        if (!res.ok) return setError(res.error);
        if (!initial) {
          setName('');
          setFields([]);
        }
        onSaved(name.trim());
      } catch {
        setError(OFFLINE);
      }
    });

  return (
    <form
      id="type-form"
      noValidate
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <TextField
        label="Nome do tipo"
        required
        maxLength={40}
        autoComplete="off"
        placeholder="Pulseira"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium text-slate-300">Campos extras no cadastro da mercadoria</legend>
        <div className="flex flex-wrap gap-x-5">
          {ITEM_TYPE_FIELDS.map((f) => (
            <label key={f.value} className="inline-flex min-h-11 items-center gap-2.5 text-base text-slate-200">
              <input
                type="checkbox"
                className="h-5 w-5 accent-emerald-500"
                checked={fields.includes(f.value)}
                onChange={(e) => setFields(e.target.checked ? [...fields, f.value] : fields.filter((x) => x !== f.value))}
              />
              {f.label}
            </label>
          ))}
        </div>
      </fieldset>
      {error ? <Alert>{error}</Alert> : null}
      <DialogFooter>
        <Button form="type-form" type="submit" loading={pending}>
          {pending ? 'Salvando…' : submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ItemTypeCard({ type }: { type: ItemType }) {
  const fields = ITEM_TYPE_FIELDS.filter((f) => type.fields.includes(f.value)).map((f) => f.label);
  return (
    <Card>
      <h3 className="font-semibold">
        {type.name} {!type.active && <Badge>Desativado</Badge>}
      </h3>
      <p className="mt-1 text-sm text-slate-400">{fields.join(', ') || 'Sem campos extras'}</p>
      <ButtonLink variant="secondary" size="sm" className="mt-3" href={`/app/configuracoes/tipos/${type.code}`}>
        Editar {type.name}
      </ButtonLink>
    </Card>
  );
}

export function ItemTypeEditor({ type }: { type?: ItemType }) {
  const { onSaved } = useDialog();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const toggle = () =>
    startTransition(async () => {
      if (!type) return;
      setError(null);
      try {
        const res = await setItemTypeActiveAction(type.code, !type.active);
        if (!res.ok) setError(res.error);
        else onSaved(type.active ? 'Tipo desativado.' : 'Tipo ativado.');
      } catch {
        setError(OFFLINE);
      }
    });
  return (
    <div className="space-y-4">
      <TypeForm initial={type} submitLabel={type ? 'Salvar tipo' : 'Cadastrar tipo'} onSaved={(name) => onSaved(`Tipo “${name}” salvo.`)} />
      {type && (
        <Button variant="secondary" loading={pending} onClick={toggle}>
          {type.active ? 'Desativar' : 'Ativar'} {type.name}
        </Button>
      )}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
