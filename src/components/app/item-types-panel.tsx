'use client';
// Configurações → Tipos de mercadoria: criar, renomear, escolher os campos de identificação e desativar.
import { useState, useTransition } from 'react';
import { saveItemTypeAction, setItemTypeActiveAction } from '@/app/actions/item-types';
import { ITEM_TYPE_FIELDS, type ItemType, type ItemTypeField } from '@/lib/domain/item-types';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/form';
import { Alert, Badge, Card } from '@/components/ui/layout';

const OFFLINE = 'Sem conexão. Atualize a tela e confira antes de tentar de novo.';

function TypeForm({ initial, submitLabel, onSaved }: { initial?: ItemType; submitLabel: string; onSaved: (name: string) => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [fields, setFields] = useState<ItemTypeField[]>(initial?.fields ?? []);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () => startTransition(async () => {
    setError(null);
    try {
      const res = await saveItemTypeAction({ name, fields }, initial?.code);
      if (!res.ok) return setError(res.error);
      if (!initial) { setName(''); setFields([]); }
      onSaved(name.trim());
    } catch {
      setError(OFFLINE);
    }
  });

  return (
    <form noValidate className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
      <TextField label="Nome do tipo" required maxLength={40} autoComplete="off" placeholder="Pulseira" value={name} onChange={(e) => setName(e.target.value)} />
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
      <Button type="submit" className="w-full" loading={pending}>{submitLabel}</Button>
    </form>
  );
}

export function NewItemTypeForm() {
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <TypeForm submitLabel="Cadastrar tipo" onSaved={setSaved} />
      {saved ? <Alert tone="success">Tipo “{saved}” cadastrado.</Alert> : null}
    </div>
  );
}

export function ItemTypeCard({ type }: { type: ItemType }) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const toggle = () => startTransition(async () => {
    setError(null);
    try {
      const res = await setItemTypeActiveAction(type.code, !type.active);
      if (!res.ok) setError(res.error);
    } catch {
      setError(OFFLINE);
    }
  });
  const fields = ITEM_TYPE_FIELDS.filter((f) => type.fields.includes(f.value)).map((f) => f.label);

  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-white [overflow-wrap:anywhere]">{type.name}</h3>
          {fields.length > 0 ? <p className="text-sm text-slate-400">{fields.join(', ')}</p> : null}
        </div>
        {type.active ? null : <Badge>Desativado</Badge>}
      </div>
      {editing ? <TypeForm initial={type} submitLabel="Salvar tipo" onSaved={() => setEditing(false)} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" size="sm" aria-label={`${editing ? 'Cancelar edição de' : 'Editar'} ${type.name}`} onClick={() => setEditing(!editing)}>{editing ? 'Cancelar' : 'Editar'}</Button>
        <Button variant="ghost" size="sm" loading={pending} aria-label={`${type.active ? 'Desativar' : 'Ativar'} ${type.name}`} onClick={toggle}>{type.active ? 'Desativar' : 'Ativar'}</Button>
      </div>
      {error ? <Alert>{error}</Alert> : null}
    </Card>
  );
}
