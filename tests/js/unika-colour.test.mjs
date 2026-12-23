import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// package.json is "type": "module", so require() would load the plain theme
// script as ESM and ignore its module.exports. Run it as a classic script with
// a CommonJS-style `module` instead.
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/unika-colour.js', import.meta.url), 'utf8'), sandbox);
const { colourFamily, escapeText, labelTone } = sandbox.module.exports;
// Arrays made inside the sandbox have another realm's prototype; copy them out.
const matchLaminates = (...args) => Array.from(sandbox.module.exports.matchLaminates(...args));

test('colour families from real ColorFill hexes', () => {
  assert.equal(colourFamily('#F6F7F4'), 'white'); // Polar White
  assert.equal(colourFamily('#3D3D3D'), 'dark'); // Black
  assert.equal(colourFamily('#63514A'), 'dark'); // Walnut
  assert.equal(colourFamily('#B18E6C'), 'oak'); // Oak Woodmix
  assert.equal(colourFamily('#D6C5AE'), 'oak'); // Sandstone
  assert.equal(colourFamily('#A3A29E'), 'grey'); // Grey Dust
  assert.equal(colourFamily('#60707C'), 'grey'); // Midnight
  assert.equal(colourFamily('#d2d0c6'), 'grey'); // lower case accepted
});

const rows = [
  { n: 'White Cement', r: 'Formica', c: '1027', stocked: true },
  { n: 'Light Concrete', r: 'Egger', c: 'F274', stocked: false },
  { n: 'Dark Concrete', r: 'Egger', c: 'F279', stocked: true },
  { n: 'B&Q Stardust', r: 'Duropal', c: 'R1', stocked: true },
];
test('matches name, range and code, case-insensitively', () => {
  assert.deepEqual(
    matchLaminates(rows, ' concrete ', 3).map((r) => r.c),
    ['F274', 'F279'],
  );
  assert.deepEqual(
    matchLaminates(rows, 'egger', 1).map((r) => r.c),
    ['F274'],
  );
  assert.deepEqual(
    matchLaminates(rows, 'f279', 3).map((r) => r.c),
    ['F279'],
  );
  assert.deepEqual(
    matchLaminates(rows, 'b&q', 3).map((r) => r.c),
    ['R1'],
  );
  assert.deepEqual(matchLaminates(rows, 'zzz', 3), []);
});
const coded = [
  { n: 'Antique White', r: 'Prime', c: '', cf: 'CF070', ts: 'TS290114' },
  { n: 'White Cement', r: 'Formica', c: '1027', cf: 'CF436', ts: 'TS290114' },
  { n: 'Off White Oak', r: 'Prime', c: 'F040', cf: 'CF081', ts: 'TS290014' },
  { n: 'White', r: 'Formica', c: '200', cf: 'CF081' },
  { n: 'Stone F0405', r: 'Egger', c: 'H1', cf: 'CF012' },
];
const names = (query, limit = 5) => matchLaminates(coded, query, limit).map((r) => r.n);
test('matches ColorFill and TopSeal codes', () => {
  assert.deepEqual(names('cf081'), ['Off White Oak', 'White']);
  assert.deepEqual(names('TS290014'), ['Off White Oak']);
});
test('matches words in any order, and every word must be there', () => {
  assert.deepEqual(names('oak  white'), ['Off White Oak']);
  assert.deepEqual(names('cement formica'), ['White Cement']);
  assert.deepEqual(names('oak cement'), []);
});
test('best matches first: the exact name or code, then names that start with the query', () => {
  assert.deepEqual(names('white'), ['White', 'White Cement', 'Antique White', 'Off White Oak']);
  assert.deepEqual(names('f040'), ['Off White Oak', 'Stone F0405']);
  // The limit is applied after the ordering.
  assert.deepEqual(names('white', 1), ['White']);
});
test('the words together come before the words apart', () => {
  const rows2 = [
    { n: 'Oak Natural', r: 'Prime', c: '' },
    { n: 'Rustic Natural Oak', r: 'Prime', c: '' },
  ];
  assert.deepEqual(
    matchLaminates(rows2, 'natural oak', 5).map((r) => r.n),
    ['Rustic Natural Oak', 'Oak Natural'],
  );
});
test('blank query returns stocked rows only, up to the limit', () => {
  assert.deepEqual(
    matchLaminates(rows, '', 2).map((r) => r.c),
    ['1027', 'F279'],
  );
});
test('escapes text for HTML', () => {
  assert.equal(escapeText(`B&Q <"'>`), 'B&amp;Q &lt;&quot;&#39;&gt;');
});

// Every ColorFill and TopSeal chip colour on the two range pages, December 2026.
const catalogueHexes = [
  '#3D3D3D',
  '#403F3E',
  '#4C5052',
  '#525252',
  '#535151',
  '#575456',
  '#5E5D5D',
  '#60707C',
  '#63514A',
  '#65686C',
  '#686764',
  '#6C6D6E',
  '#6D6A67',
  '#716058',
  '#797B7C',
  '#837E79',
  '#886D52',
  '#8D8D8A',
  '#96948E',
  '#987C6A',
  '#A3A29E',
  '#A8A7A1',
  '#ACB1B4',
  '#AE9782',
  '#AF8F6E',
  '#B09B85',
  '#B18E6C',
  '#B3B1AC',
  '#B5A089',
  '#BDA992',
  '#BEB8B0',
  '#C1AA8F',
  '#C1C1BA',
  '#C8BDA8',
  '#CCCFD0',
  '#CFD0C9',
  '#D2D0C6',
  '#D3CEBF',
  '#D6C5AE',
  '#D9D3C9',
  '#D9DAD3',
  '#D9DBDA',
  '#DADDD7',
  '#DCDBD3',
  '#DEDCD6',
  '#E3D7C8',
  '#E3DACC',
  '#E5E3DA',
  '#E5E9E2',
  '#E7E3D7',
  '#F2EEE6',
  '#F2F0EB',
  '#F6F7F4',
];
// WCAG contrast, worked out here rather than shared with the code under test.
const luminance = (hex) => {
  const [r, g, b] = [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one, two) => {
  const [dark, light] = [luminance(one), luminance(two)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
};
const toneHex = { ink: '#1a1c22', white: '#ffffff', black: '#000000' };

test('label tone: white on dark swatches, ink on light ones', () => {
  assert.equal(labelTone('#3d3d3d'), 'white'); // Black
  assert.equal(labelTone('#63514A'), 'white'); // Walnut
  assert.equal(labelTone('#e8e4da'), 'ink'); // Soft White
  assert.equal(labelTone('#A3A29E'), 'ink'); // Grey Dust
});
test('label tone is black on mid tones where ink and white both fall short', () => {
  assert.equal(labelTone('#797B7C'), 'black'); // Stardust CF086
  assert.equal(labelTone('#837e79'), 'black'); // Grey Oak CF153
  assert.equal(labelTone('#987C6A'), 'black'); // Brown CF416
});
test('label tone reaches 4.5:1 on every catalogue colour', () => {
  assert.equal(catalogueHexes.length, 53);
  for (const hex of catalogueHexes) {
    const ratio = contrast(hex, toneHex[labelTone(hex)]);
    assert.ok(ratio >= 4.5, `${hex} ${labelTone(hex)} ${ratio.toFixed(2)}`);
  }
});
test('label tone reaches 4.5:1 on every grey', () => {
  for (let v = 0; v < 256; v++) {
    const hex = `#${v.toString(16).padStart(2, '0').repeat(3)}`;
    assert.ok(contrast(hex, toneHex[labelTone(hex)]) >= 4.5, hex);
  }
});
test('label tone is ink for a blank or malformed hex', () => {
  for (const hex of ['', undefined, null, '#000', '3d3d3d', '#zzzzzz', '#3d3d3d00']) {
    assert.equal(labelTone(hex), 'ink', String(hex));
  }
});
