'use client';

import type { DocumentDraft } from '@/lib/domain/finance-document';
import type { Option } from '@/lib/domain/finance';
import { DateField } from '@/components/ui/date-field';
import { MoneyField, SelectField, TextField } from '@/components/ui/form';
import { fieldGrid } from './transaction-layout';

export function DocumentFields({
  value,
  onChange,
  types,
}: {
  value: DocumentDraft;
  onChange: (value: DocumentDraft) => void;
  types: Option[];
}) {
  const text = (key: keyof DocumentDraft, label: string, maxLength: number, placeholder: string) => (
    <TextField
      label={label}
      maxLength={maxLength}
      placeholder={placeholder}
      value={value[key]}
      onChange={(e) => onChange({ ...value, [key]: e.target.value })}
    />
  );
  return (
    <div className={fieldGrid}>
      <SelectField
        label="Tipo de documento"
        required
        value={value.type_id}
        options={types}
        onChange={(type_id) => onChange({ ...value, type_id })}
      />
      {text('number', 'Número', 60, 'Ex.: 1234')}
      {text('series', 'Série', 20, 'Ex.: 1')}
      <DateField
        label="Data de emissão"
        value={value.issued_on}
        onChange={(issued_on) => onChange({ ...value, issued_on })}
      />
      <MoneyField
        label="Valor do documento"
        value={value.amount}
        onChange={(amount) => onChange({ ...value, amount })}
        hint="Só referência. Não altera o valor da transação."
      />
      <div className="col-span-full">
        {text('key', 'Chave de acesso ou código de verificação', 120, 'Chave da NF-e/NFS-e, ou o código do comprovante')}
      </div>
      <div className="col-span-full">
        {text('notes', 'Observação do documento', 500, 'Ex.: nota do fornecedor referente ao pedido')}
      </div>
    </div>
  );
}
