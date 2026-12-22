import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs).
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/colour-range.js', import.meta.url), 'utf8'), sandbox);
const { addLabel, matchesFilter, actionFor, cellView, summaryText, cartQuantities } = sandbox.module.exports;
// The refusal classifier is shared with the matchers, in unika-colour.js.
const shared = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/unika-colour.js', import.meta.url), 'utf8'), shared);
const { addFailure } = shared.module.exports;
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
  const text = (colours, format) => summaryText(colours, format).text;
  assert.equal(text([lightStone, walnut, black], 'tube'), '1 colour, $13.38 NZD each');
  assert.equal(text([lightStone, walnut, black], 'kit'), '3 colours, $17.35 NZD each');
  const outer = { ...tube, price: '$104.87 NZD', pack: 'per outer of 9' };
  assert.equal(
    text([{ ...lightStone, variants: { tube: outer } }, lightStone], 'tube'),
    '2 colours, $104.87 NZD per outer of 9',
  );
  assert.equal(text([], 'tube'), '');
});

test('the tax note is hidden when the line above the grid has no price', () => {
  const walnut = { name: 'Walnut', family: 'dark', variants: { tube: { ...tube, available: false } } };
  const maxed = { name: 'Brown', family: 'oak', variants: { tube: { ...tube, maxed: true } } };
  assert.deepEqual(plain(summaryText([walnut, maxed], 'tube')), {
    text: 'None of these colours is in stock',
    priced: false,
  });
  assert.equal(summaryText([lightStone], 'tube').priced, true);
  assert.equal(summaryText([], 'tube').priced, false);
});

test('the accessible name starts with the visible label and names the colour', () => {
  const view = (colour, format, quantities, failure) =>
    plain(cellView(colour, format, formats, quantities || {}, failure));
  assert.deepEqual(view(lightStone, 'tube'), {
    kind: 'add',
    label: 'Add',
    name: 'Add Light Stone CF436',
    outlined: false,
    message: '',
  });
  assert.deepEqual(view(lightStone, 'kit', { 12: 2 }), {
    kind: 'add',
    label: '2 in cart, add',
    name: '2 in cart, add Light Stone CB436',
    outlined: true,
    message: '',
  });
  const soldOut = { ...lightStone, variants: { tube: { ...tube, available: false }, kit } };
  assert.equal(view(soldOut, 'tube').name, 'Sold out, Light Stone CF436');
  const tubeOnly = { ...lightStone, code: 'CF436', variants: { tube } };
  assert.equal(view(tubeOnly, 'kit').name, 'Tube only, Light Stone CF436');
  const kitOnly = { ...lightStone, code: 'CB436', variants: { kit } };
  assert.equal(view(kitOnly, 'tube').name, 'Kit only, Light Stone CB436');
  for (const v of [view(soldOut, 'tube'), view(tubeOnly, 'kit'), view(lightStone, 'tube', { 11: 1 })]) {
    assert.ok(v.name.startsWith(v.label), v.name);
  }
});

test("a failed add: retry for network errors, the store's reason for a refusal", () => {
  const retry = (view) => plain(cellView(lightStone, 'tube', formats, {}, view));
  assert.deepEqual(retry(addFailure(0, null)), {
    kind: 'add',
    label: 'Try again',
    name: 'Try again, add Light Stone CF436',
    outlined: false,
    message: '',
  });
  const refused = addFailure(422, { status: 422, description: 'Cannot add this right now.' });
  assert.deepEqual(plain(refused), { kind: 'refused', message: 'Cannot add this right now.' });
  assert.equal(retry(refused).label, 'Add');
  assert.equal(retry(refused).message, 'Cannot add this right now.');
  const maxedVariant = { ...lightStone, variants: { tube: { ...tube, maxed: true }, kit } };
  const maxed = plain(
    cellView(
      maxedVariant,
      'tube',
      formats,
      { 11: 2 },
      addFailure(422, { description: "You can't add more Light Stone to the cart." }),
    ),
  );
  assert.equal(maxed.kind, 'note');
  assert.equal(maxed.label, 'No more in stock');
  assert.equal(maxed.name, 'No more in stock, Light Stone CF436');
  assert.equal(maxed.message, "You can't add more Light Stone to the cart.");
});

test('a 422 is read for whether any more can be added', () => {
  const kind = (description) => addFailure(422, { description }).kind;
  assert.equal(kind("The product 'ColorFill – Brown' is already sold out."), 'soldout');
  assert.equal(kind("You can't add more ColorFill – Brown - Tube 25g / Single to the cart."), 'maxed');
  assert.equal(kind('You can’t add more Brown to the cart.'), 'maxed');
  assert.equal(kind('All 2 ColorFill – Brown are in your cart.'), 'maxed');
  assert.equal(kind('Only 3 of Brown are available.'), 'maxed');
  assert.equal(kind('The maximum quantity of this item is already in your cart.'), 'maxed');
  assert.equal(kind('This item is not available in your market.'), 'refused');
  assert.equal(addFailure(422, null).message, 'This colour cannot be added right now.');
  assert.equal(addFailure(500, { description: 'x' }).kind, 'retry');
  assert.equal(addFailure(0, null).kind, 'retry');
});

test('No more in stock replaces Add once the cart holds all there is', () => {
  const colour = { ...lightStone, variants: { tube: { ...tube, maxed: true }, kit } };
  assert.deepEqual(plain(actionFor(colour, 'tube', formats, {})), { kind: 'note', label: 'No more in stock' });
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

test('enqueue: a throwing add is recovered and the next add still runs', async () => {
  const { enqueue } = sandbox.module.exports;
  const order = [];
  let queue = Promise.resolve();
  queue = enqueue(
    queue,
    () => {
      order.push('first');
      throw new Error('result handler broke');
    },
    (error) => order.push('recovered: ' + error.message),
  );
  queue = enqueue(
    queue,
    () => order.push('second'),
    () => order.push('unexpected'),
  );
  await queue;
  assert.deepEqual(order, ['first', 'recovered: result handler broke', 'second']);
});

test('enqueue: a throwing recover does not stall the queue', async () => {
  const { enqueue } = sandbox.module.exports;
  const order = [];
  let queue = enqueue(
    Promise.resolve(),
    () => Promise.reject(new Error('network')),
    () => {
      throw new Error('render broke');
    },
  );
  queue = enqueue(
    queue,
    () => order.push('next'),
    () => {},
  );
  await queue;
  assert.deepEqual(order, ['next']);
});
