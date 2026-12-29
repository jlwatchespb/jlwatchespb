// Campos dinâmicos dos tipos de mercadoria: definição, digitação, gravação e leitura.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COLORS } from '../../src/lib/colors';
import { cleanFields, columnsFrom, fieldText, formatField, largestNumber, maskNumber, parseField, valuesOf, type ItemField } from '../../src/lib/domain/item-fields';
import { costTypesOf, fieldsOfType, onlyItemType, type ItemType } from '../../src/lib/domain/item-types';

const field = (f: Partial<ItemField>): ItemField => ({ key: '', label: 'Campo', kind: 'texto', ...f });
const clean = (...fields: Array<Partial<ItemField>>) => cleanFields(fields.map(field));
const saved = (...fields: Array<Partial<ItemField>>) => {
  const res = clean(...fields);
  assert.ok(res.ok, res.ok ? '' : res.error);
  return res.fields;
};
const refused = (text: RegExp, ...fields: Array<Partial<ItemField>>) => {
  const res = clean(...fields);
  assert.ok(!res.ok && text.test(res.error), res.ok ? 'aceitou' : res.error);
};

// Definição
assert.deepEqual(saved({ label: ' Cor  do Fundo ', kind: 'cor', digits: 3, options: ['x'] }), [{ key: 'cor_do_fundo', label: 'Cor do Fundo', kind: 'cor' }], 'guarda só o que o tipo do campo usa');
assert.deepEqual(saved({ key: 'vidro', label: 'Cristal' }, { label: 'Vidro' }).map((f) => f.key), ['vidro', 'vidro_2'], 'renomear mantém a chave; campo novo não rouba a dela');
assert.equal(saved({ label: '***' })[0].key, 'campo');
assert.deepEqual(saved({ kind: 'lista', options: [' Automático ', 'automatico', '', 'Quartzo'] })[0].options, ['Automático', 'Quartzo'], 'opções repetidas e vazias saem');
refused(/^Campo 2: informe o nome/, { label: 'A' }, { label: ' ' });
refused(/^Campo 2: já existe outro campo/, { label: 'Vidro' }, { label: 'VIDRO' });
refused(/pelo menos uma opção/, { kind: 'lista', options: [' '] });
refused(/informe a unidade/, { kind: 'medida' });
refused(/não cabe na medida/, { kind: 'medida', unit: 'atm', digits: 2, options: ['100'] });
refused(/maior que as casas decimais/, { kind: 'numero', digits: 2, decimals: 2 });
refused(/casas decimais/, { kind: 'numero', decimals: 9 });
refused(/tipo do campo/, { kind: 'foto' as 'texto' });
refused(/identificar/, { key: 'Ruim!', label: 'A' });
assert.ok(!clean(...Array.from({ length: 41 }, (_, i) => ({ label: `C${i}` }))).ok);
assert.ok(!cleanFields('x' as unknown as ItemField[]).ok && !cleanFields([null as unknown as ItemField]).ok);

// Número: casas decimais e máximo de dígitos
const year = field({ kind: 'numero', decimals: 0, digits: 4 });
const size = field({ kind: 'numero', decimals: 1, digits: 3 });
assert.deepEqual([largestNumber(year), largestNumber(size)], ['9999', '99,9']);
assert.deepEqual(['20199', '2.019', '20a19', '20,19'].map((v) => maskNumber(year, v)), ['2019', '2019', '2019', '20']);
assert.deepEqual(['41.5', '41,55', '4155', ',5', '41,', '1.041,5'].map((v) => maskNumber(size, v)), ['41,5', '41,5', '41', '0,5', '41,', '10,5']);
assert.deepEqual([parseField(size, '41,5'), parseField(size, '41,'), parseField(size, ' ')], [{ ok: true, value: 41.5 }, { ok: true, value: 41 }, { ok: true, value: null }]);
for (const [f, text] of [[year, '20190'], [year, '20,5'], [size, '141,5'], [size, '1,55'], [year, '-5'], [year, 'abc'], [year, '1e3']] as const) assert.ok(!parseField(f, text).ok, text);
assert.ok(parseField(year, '0099').ok, 'zero à esquerda não conta');

// Lista, cor, sim ou não
const list = field({ kind: 'lista', options: ['Automático', 'Quartzo'] });
assert.ok(parseField(list, 'Quartzo').ok && !parseField(list, 'Corda').ok);
assert.ok(parseField(list, 'Corda', 'Corda').ok, 'opção retirada continua valendo onde já era usada');
assert.ok(parseField(field({ kind: 'cor' }), 'Azul').ok && !parseField(field({ kind: 'cor' }), 'Azulão').ok);
assert.deepEqual([parseField(field({ kind: 'booleano' }), 'nao'), parseField(field({ kind: 'booleano' }), 'talvez').ok], [{ ok: true, value: false }, false]);
assert.ok(!parseField(field({}), 'x'.repeat(121)).ok);
assert.equal(new Set(COLORS.map((c) => c.name)).size, COLORS.length);

// Leitura
assert.deepEqual([formatField(field({ kind: 'medida', unit: 'atm' }), 10), formatField(field({ kind: 'booleano' }), false), formatField(size, 41.5), formatField(size, undefined)], ['10 atm', 'Não', '41,5', '']);
assert.deepEqual([fieldText(year, '2019'), fieldText(year, 'antigo'), fieldText(field({}), 41.5), fieldText(field({}), true)], ['2019', '', '41,5', 'Sim'], 'campo que mudou de tipo aproveita o que der');

// Gravação: marca e modelo nas colunas, o resto em attributes, e o que não é do tipo fica intacto
const fields = [field({ key: 'marca' }), field({ key: 'cor', kind: 'cor' }), field({ key: 'bezel', kind: 'booleano' })];
const before = { brand: 'Seiko', model: 'SBTR', attributes: { cor: 'Azul', antigo: 'fica' } };
assert.deepEqual(columnsFrom(fields, { marca: 'Orient', cor: '', bezel: 'nao', intruso: 'x' }, before), { ok: true, columns: { brand: 'Orient', attributes: { antigo: 'fica', bezel: false } } });
assert.deepEqual(columnsFrom(fields, {}, before), { ok: true, columns: { attributes: before.attributes } }, 'campo que não veio não é apagado');
assert.deepEqual(before.attributes, { cor: 'Azul', antigo: 'fica' });
assert.deepEqual(valuesOf(before), { marca: 'Seiko', modelo: 'SBTR', cor: 'Azul', antigo: 'fica' });

// Tipos
const types: ItemType[] = [{ code: 'relogio', name: 'Relógio', fields, costTypes: ['Polimento', 'Frete'], active: true }, { code: 'b', name: 'B', fields: [], costTypes: ['frete', 'Tinta'], active: false }];
assert.deepEqual([onlyItemType(types), onlyItemType(types.map((t) => ({ ...t, active: true })))], ['relogio', '']);
assert.deepEqual([costTypesOf(types, 'relogio'), costTypesOf(types, 'b')], [['Polimento', 'Frete'], ['frete', 'Tinta']]);
assert.deepEqual(costTypesOf(types.map((t) => ({ ...t, active: true })), null), ['Polimento', 'Frete', 'Tinta'], 'sem tipo: os de todos os tipos ativos, sem repetir');
assert.deepEqual(costTypesOf(types, 'apagado'), ['Polimento', 'Frete']);
assert.deepEqual(fieldsOfType(types, null).map((f) => f.key), ['marca', 'modelo']);

// O Relógio que a migração grava passa pelas mesmas regras da tela, sem mudar nada
const sql = fs.readFileSync('supabase/migrations/20261229200000_dynamic_item_types.sql', 'utf8');
const seeded = JSON.parse(/'Relógio', '(\[[\s\S]*?\])'\)/.exec(sql)![1]) as ItemField[];
assert.deepEqual(cleanFields(seeded), { ok: true, fields: seeded });
assert.equal(seeded.length, 15);
console.log('Campos dinâmicos: definição, limites, gravação e leitura conferidos.');
