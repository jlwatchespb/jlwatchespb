// Campo de data e listas de escolha: contas e busca, sem navegador.
import assert from 'node:assert/strict';
import { addMonthsISO, maskDate, monthGrid, parseDateInput } from '../../src/lib/calendar';
import { filterOptions, moveActive } from '../../src/components/ui/select';

assert.deepEqual(['0', '0503', '05032026', '05/03/20269'].map(maskDate), ['0', '05/03', '05/03/2026', '05/03/2026']);
assert.deepEqual(['05/03/2026', '05032026', '2026-03-05', '29/02/2028'].map(parseDateInput), ['2026-03-05', '2026-03-05', '2026-03-05', '2028-02-29']);
for (const bad of ['', '05/03', '05/03/26', '31/02/2026', '29/02/2027', '00/01/2026', '01/13/2026', '01/01/0026']) assert.equal(parseDateInput(bad), null, bad);
assert.equal(addMonthsISO('2026-01-31', 1), '2026-02-28');
assert.equal(addMonthsISO('2026-12-15', 1), '2027-01-15');
assert.equal(addMonthsISO('2028-02-29', -12), '2027-02-28');
const grid = monthGrid('2026-12');
assert.deepEqual([grid.length, grid[0], grid[2], grid[41]], [42, '2026-11-29', '2026-12-01', '2027-01-09']);
assert.equal(new Set(grid).size, 42);

const cities = ['Santo André', 'São Paulo', 'Osasco', 'Mogi das Cruzes'].map((label) => ({ value: label, label }));
assert.deepEqual(filterOptions(cities, 'sao').map((o) => o.label), ['São Paulo']);
assert.deepEqual(filterOptions(cities, 'S').map((o) => o.label)[0], 'Santo André', 'quem começa com o texto vem antes');
assert.equal(filterOptions(cities, ' ').length, 4);
assert.deepEqual([moveActive('ArrowDown', 3, 4), moveActive('ArrowUp', 0, 4), moveActive('PageDown', 0, 4), moveActive('a', 0, 4)], [3, 0, 3, null]);
console.log('✔ campos de data e listas');
