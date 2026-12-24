import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme scripts, run as classic scripts (see unika-colour.test.mjs).
function load(name) {
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(readFileSync(new URL(`../../assets/${name}`, import.meta.url), 'utf8'), sandbox);
  return sandbox.module.exports;
}
const { matchLaminates } = load('unika-colour.js');
const { laminateRow, matchingRows } = load('matcher-table.js');

const cell = (text) => ({ textContent: `\n  ${text}\n` });
const tableRow = (range, name, code, cf, ts) => ({
  dataset: { laminateCode: code },
  cells: [range, name, cf, 'Add', '', '', ts, '', ''].map(cell),
});
const rows = [
  tableRow('Formica', 'Concrete Formwood', '6362', 'CF436', 'TS12'),
  tableRow('Laminex', 'Black & White', 'AB-204', 'CF050', ''),
  tableRow('Laminex', 'Paper Concrete', '6400', 'CF436', 'TS12'),
].map(laminateRow);
const found = (query) => {
  const matches = matchingRows(rows, query, matchLaminates);
  return matches && [...matches];
};

test('a table row gives the fields the home search looks at', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(rows[0])), {
    n: 'Concrete Formwood',
    r: 'Formica',
    s: '',
    c: '6362',
    cf: 'CF436',
    ts: 'TS12',
  });
});

test('a row with no ColorFill match still gives its laminate', () => {
  const row = laminateRow({ dataset: { laminateCode: '99' }, cells: [cell('Egger'), cell('Oak')] });
  assert.deepEqual(JSON.parse(JSON.stringify(row)), { n: 'Oak', r: 'Egger', s: '', c: '99', cf: '', ts: '' });
});

test('a laminate is found by its own code, which the table does not show', () => {
  assert.deepEqual(found('6362'), [0]);
  assert.deepEqual(found(' ab-204 '), [1]);
});

test('names, ranges and ColorFill codes find their rows, by position in the table', () => {
  assert.deepEqual(found('concrete').sort(), [0, 2]);
  assert.deepEqual(found('cf050'), [1]);
  assert.deepEqual(found('laminex concrete'), [2]);
  assert.deepEqual(found('nothing like it'), []);
});

test('a blank search leaves every row in', () => {
  assert.equal(found('  '), null);
});

test('a row shown as "Formica and Laminex" is found by either brand and by the range as stored', () => {
  const joint = tableRow('Formica and Laminex', 'Polar White', '6300', 'CF081', 'TS01');
  joint.dataset.range = 'Formica-laminex';
  const table = [laminateRow(joint), rows[0]];
  const find = (query) => [...matchingRows(table, query, matchLaminates)].sort();
  assert.deepEqual(find('Formica'), [0, 1]);
  assert.deepEqual(find('Laminex'), [0]);
  assert.deepEqual(find('laminex polar'), [0]);
  assert.deepEqual(find('formica-laminex'), [0]);
});
