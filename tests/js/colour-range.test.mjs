import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs).
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/colour-range.js', import.meta.url), 'utf8'), sandbox);
const { addLabel, matchesFilter, actionFor, summaryText, cartQuantities } = sandbox.module.exports;
// Objects made inside the sandbox have another realm's prototype; copy them out.
const plain = (value) => JSON.parse(JSON.stringify(value));

const formats = [
  { key: 'tube', only: 'Tube only' },
  { key: 'kit', only: 'Kit only' },
];

const tube = { id: 11, code: 'CF436', price: '$13.38 NZD', pack: 'each', available: true };
const kit = { id: 12, code: 'CB436', price: '$17.35 NZD', pack: 'each', available: true };
const lightStone = { name: 'Light Stone', family: 'white', variants: { tube, kit } };

test('the Add label counts what is already in the cart', () => {
  assert.equal(addLabel(0), 'Add');
  assert.equal(addLabel(1), '1 in cart, add');
  assert.equal(addLabel(12), '12 in cart, add');
});

test('filters by family and by name or any format code', () => {
  assert.equal(matchesFilter(lightStone, '', 'all'), true);
  assert.equal(matchesFilter(lightStone, '', 'white'), true);
  assert.equal(matchesFilter(lightStone, '', 'dark'), false);
  assert.equal(matchesFilter(lightStone, '  light ST ', 'all'), true);
  assert.equal(matchesFilter(lightStone, 'cf436', 'all'), true);
  assert.equal(matchesFilter(lightStone, 'CB436', 'white'), true);
  assert.equal(matchesFilter(lightStone, 'cf436', 'grey'), false);
  assert.equal(matchesFilter(lightStone, 'walnut', 'all'), false);
});

test('Add uses the chosen format and counts only that variant', () => {
  assert.deepEqual(plain(actionFor(lightStone, 'tube', formats, {})), {
    kind: 'add',
    variant: tube,
    label: 'Add',
    inCart: 0,
  });
  assert.deepEqual(plain(actionFor(lightStone, 'kit', formats, { 11: 3, 12: 2 })), {
    kind: 'add',
    variant: kit,
    label: '2 in cart, add',
    inCart: 2,
  });
});

test('a sold-out variant shows Sold out, not an Add that fails', () => {
  const colour = { ...lightStone, variants: { tube: { ...tube, available: false }, kit } };
  assert.deepEqual(plain(actionFor(colour, 'tube', formats, {})), { kind: 'note', label: 'Sold out' });
});

test('a colour without the chosen format names the format it does come in', () => {
  const tubeOnly = { ...lightStone, variants: { tube } };
  const kitOnly = { ...lightStone, variants: { kit } };
  assert.deepEqual(plain(actionFor(tubeOnly, 'kit', formats, {})), { kind: 'note', label: 'Tube only' });
  assert.deepEqual(plain(actionFor(kitOnly, 'tube', formats, {})), { kind: 'note', label: 'Kit only' });
  assert.deepEqual(plain(actionFor({ ...lightStone, variants: {} }, 'tube', formats, {})), {
    kind: 'note',
    label: 'Sold out',
  });
});

test('the line above the grid counts only colours that can be added', () => {
  const walnut = { name: 'Walnut', family: 'dark', variants: { tube: { ...tube, id: 21, available: false }, kit } };
  const black = { name: 'Black', family: 'dark', variants: { kit } };
  assert.equal(summaryText([lightStone, walnut, black], 'tube'), '1 colour, $13.38 NZD each');
  assert.equal(summaryText([lightStone, walnut, black], 'kit'), '3 colours, $17.35 NZD each');
  const outer = { ...tube, price: '$104.87 NZD', pack: 'per outer of 9' };
  assert.equal(
    summaryText([{ ...lightStone, variants: { tube: outer } }, lightStone], 'tube'),
    '2 colours, $104.87 NZD per outer of 9',
  );
  assert.equal(summaryText([walnut], 'tube'), 'None of these colours is in stock');
  assert.equal(summaryText([], 'tube'), '');
});

test('cart quantities add up lines of the same variant', () => {
  assert.deepEqual(
    plain(
      cartQuantities([
        [11, 2],
        [12, 1],
        [11, 3],
      ]),
    ),
    { 11: 5, 12: 1 },
  );
  assert.deepEqual(plain(cartQuantities(null)), {});
});
