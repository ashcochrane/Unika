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
test('blank query returns stocked rows only, up to the limit', () => {
  assert.deepEqual(
    matchLaminates(rows, '', 2).map((r) => r.c),
    ['1027', 'F279'],
  );
});
test('escapes text for HTML', () => {
  assert.equal(escapeText(`B&Q <"'>`), 'B&amp;Q &lt;&quot;&#39;&gt;');
});

test('label tone: white on dark swatches, ink on light ones', () => {
  assert.equal(labelTone('#3d3d3d'), 'white'); // Black
  assert.equal(labelTone('#63514A'), 'white'); // Walnut
  assert.equal(labelTone('#e8e4da'), 'ink'); // Soft White
  assert.equal(labelTone('#A3A29E'), 'ink'); // Grey Dust
});
test('label tone turns at a brightness of 125', () => {
  assert.equal(labelTone('#7c7c7c'), 'white');
  assert.equal(labelTone('#7d7d7d'), 'ink');
});
test('label tone is ink for a blank or malformed hex', () => {
  for (const hex of ['', undefined, null, '#000', '3d3d3d', '#zzzzzz', '#3d3d3d00']) {
    assert.equal(labelTone(hex), 'ink', String(hex));
  }
});
