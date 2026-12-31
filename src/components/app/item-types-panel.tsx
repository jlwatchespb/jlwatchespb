'use client';
// Configurações → Tipos de mercadoria: criar, renomear, montar os campos do cadastro e os tipos de custo, e desativar.
import { useState, useTransition } from 'react';
import { saveItemTypeAction, setItemTypeActiveAction } from '@/app/actions/item-types';
import type { ItemType } from '@/lib/domain/item-types';
import { addNames, addTyped, ItemFieldsEditor, OptionsField, type FieldDraft } from '@/components/app/item-fields-editor';
import { DialogFooter, useDialog } from '@/components/ui/responsive-dialog';
import { Button } from '@/components/ui/button';
import { RecordActions } from './record-actions';
import { TextField } from '@/components/ui/form';
import { Alert, Badge, Card } from '@/components/ui/layout';

const OFFLINE = 'Sem conexão. Atualize a tela e confira antes de tentar de novo.';

const sheetOf = (code: string) => `/app/configuracoes/tipos/${code}`;

function TypeForm({ initial, submitLabel, onSaved }: { initial?: ItemType; submitLabel: string; onSaved: (name: string, code: string) => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [fields, setFields] = useState<FieldDraft[]>(() => (initial?.fields ?? []).map((f, id) => ({ ...f, id })));
  const [open, setOpen] = useState<number | null>(null);
  const [costTypes, setCostTypes] = useState(initial?.costTypes ?? []);
  const [typingCost, setTypingCost] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const addCostTypes = () => {
    const next = addNames(costTypes, typingCost);
    setCostTypes(next);
    setTypingCost('');
    return next;
  };

  const save = () =>
    startTransition(async () => {
      setError(null);
      const ready = fields.map(addTyped);
      setFields(ready);
      const costs = addCostTypes();
      try {
        const res = await saveItemTypeAction({ name, fields: ready, costTypes: costs }, initial?.code);
        if (!res.ok) {
          const wrong = /^Campo (\d+):/.exec(res.error);
          if (wrong) setOpen(fields[Number(wrong[1]) - 1].id);
          return setError(res.error);
        }
        onSaved(name.trim(), res.code);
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
      <ItemFieldsEditor
        fields={fields}
        onChange={(next) => {
          setFields(next);
          setError(null); // o aviso cita o número do campo, que pode ter mudado
        }}
        open={open}
        onOpen={setOpen}
      />
      <fieldset className="min-w-0 space-y-3">
        <legend className="mb-1.5 text-base font-semibold text-white">Tipos de custo</legend>
        <p className="text-sm text-slate-400">São as opções ao adicionar um custo em uma mercadoria deste tipo. Remover um tipo de custo não apaga os custos já lançados.</p>
        <OptionsField
          label="Novo tipo de custo"
          hint="Um por vez, ou vários separados por ponto e vírgula"
          addLabel="Adicionar tipo de custo"
          listLabel="Tipos de custo cadastrados"
          options={costTypes}
          typing={typingCost}
          onType={(text) => {
            setTypingCost(text);
            setError(null);
          }}
          onAdd={addCostTypes}
          onRemove={(name) => {
            setCostTypes(costTypes.filter((c) => c !== name));
            setError(null);
          }}
        />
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
  return (
    <Card className="relative">
      <h3 className="font-semibold min-h-8 pr-11 wrap-anywhere">
        {type.name} {!type.active && <Badge>Desativado</Badge>}
      </h3>
      <p className="mt-1 text-sm text-slate-400">{type.fields.map((f) => f.label).join(', ') || 'Sem campos próprios'}</p>
      <p className="mt-1 text-sm text-slate-400">Custos: {type.costTypes.join(', ') || 'nenhum'}</p>
      <div className="absolute right-2 top-2">
        <RecordActions kind="item_types" recordId={type.code} name={type.name} links={[{ label: 'Editar', href: sheetOf(type.code) }]} />
      </div>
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
        else onSaved(type.active ? 'Tipo desativado.' : 'Tipo ativado.', sheetOf(type.code));
      } catch {
        setError(OFFLINE);
      }
    });
  return (
    <div className="space-y-4">
      <TypeForm initial={type} submitLabel={type ? 'Salvar tipo' : 'Cadastrar tipo'} onSaved={(name, code) => onSaved(`Tipo “${name}” salvo.`, sheetOf(code))} />
      {type && (
        <Button variant="secondary" loading={pending} onClick={toggle}>
          {type.active ? 'Desativar' : 'Ativar'} {type.name}
        </Button>
      )}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}
