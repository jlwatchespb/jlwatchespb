'use client';
// Um campo do tipo de mercadoria: mostra o controle certo para texto, número, sim/não, cor, medida ou lista.
import { COLORS } from '@/lib/colors';
import { maskNumber, type ItemField } from '@/lib/domain/item-fields';
import { Choice, SelectField, SuggestField, TextField } from '@/components/ui/form';
import type { Option } from '@/components/ui/select';

const NONE: Option = { value: '', label: 'Não informado' };
const COLOR_OPTIONS: Option[] = COLORS.map((c) => ({ value: c.name, label: c.name, swatch: c.css }));

export function ItemFieldInput({ field, value, onChange }: { field: ItemField; value: string; onChange: (value: string) => void }) {
  switch (field.kind) {
    case 'numero':
    case 'medida': {
      const label = field.unit ? `${field.label} (${field.unit})` : field.label;
      const inputMode = field.decimals ? 'decimal' : 'numeric';
      const change = (text: string) => onChange(maskNumber(field, text));
      return field.options?.length ? (
        <SuggestField label={label} inputMode={inputMode} suggestions={field.options} value={value} onChange={change} />
      ) : (
        <TextField label={label} inputMode={inputMode} autoComplete="off" value={value} onChange={(e) => change(e.target.value)} />
      );
    }
    case 'booleano':
      return (
        <Choice
          label={field.label}
          value={value || null}
          // Tocar de novo na resposta marcada volta para "não informado"
          onChange={(next) => onChange(next === value ? '' : next)}
          options={[
            { value: 'sim', label: 'Sim' },
            { value: 'nao', label: 'Não' },
          ]}
        />
      );
    case 'cor':
    case 'lista': {
      const options = field.kind === 'cor' ? COLOR_OPTIONS : (field.options ?? []).map((o) => ({ value: o, label: o }));
      // Opção retirada do tipo continua valendo onde já foi usada
      const removed = value && !options.some((o) => o.value === value) ? [{ value, label: value }] : [];
      return <SelectField label={field.label} value={value} onChange={onChange} options={[NONE, ...options, ...removed]} />;
    }
    default:
      return <TextField label={field.label} autoComplete="off" maxLength={120} value={value} onChange={(e) => onChange(e.target.value)} />;
  }
}
