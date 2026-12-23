import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs).
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/colour-range.js', import.meta.url), 'utf8'), sandbox);
const { matchesFilter, variantFor, cellView, headingText, leadVariant, shippingLine, cartQuantities, storedFormat } =
  sandbox.module.exports;
// The refusal classifier is shared with the matchers, in unika-colour.js.
const shared = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/unika-colour.js', import.meta.url), 'utf8'), shared);
const { addFailure } = shared.module.exports;
// Objects made inside the sandbox have another realm's prototype; copy them out.
const plain = (value) => JSON.parse(JSON.stringify(value));

// The formatter behind the buy bar's total; the cart bar uses the same one.
const money = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/product-buy-bar.js', import.meta.url), 'utf8'), money);
const nzd = money.module.exports.moneyFormatter('$1,234,567.89 NZD');

const formats = [
  { key: 'tube', only: 'Tube only' },
  { key: 'kit', only: 'Boxed kit only' },
];

// Liquid sends, per format, the one variant this buyer adds; ids are all of
// the format's variants (its Single and its Outer).
const tube = { id: 11, ids: [11, 13], code: 'CF436', price: '$13.38 NZD', pack: 'each', outer: false, available: true };
const kit = { id: 12, ids: [12, 14], code: 'CB436', price: '$17.35 NZD', pack: 'each', outer: false, available: true };
const tubeOuter = { ...tube, id: 13, price: '$104.87 NZD', pack: 'per outer of 9', outer: true };
const lightStone = {
  name: 'Light Stone',
  code: 'CF436',
  codes: ['CF436', 'CB436'],
  family: 'white',
  variants: { tube, kit },
};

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

test('the Format control chooses which variant is added', () => {
  assert.deepEqual(plain(variantFor(lightStone, 'tube', false)), tube);
  assert.deepEqual(plain(variantFor(lightStone, 'kit', false)), kit);
  assert.equal(variantFor(lightStone, 'kit', false).price, '$17.35 NZD');
});

test('a colour with one format has no variant in the other', () => {
  assert.equal(variantFor({ ...lightStone, variants: { tube } }, 'kit', false), null);
  assert.equal(variantFor({ ...lightStone, variants: {} }, 'tube', false), null);
  const topseal = { name: 'Black', variants: { one: { ...tube, code: 'TS290010' } } };
  assert.equal(variantFor(topseal, 'one', false).code, 'TS290010');
});

test('a buyer of outers only is never given a Single', () => {
  assert.equal(variantFor({ ...lightStone, variants: { tube: tubeOuter } }, 'tube', true).id, 13);
  assert.equal(variantFor(lightStone, 'tube', true), null);
  assert.equal(variantFor({ ...lightStone, variants: { tube: tubeOuter } }, 'tube', false).id, 13);
});

test('headings count colours in stock, due back or sold out', () => {
  assert.equal(headingText(22, true, true), '22 colours in stock');
  assert.equal(headingText(1, true, true), '1 colour in stock');
  assert.equal(headingText(0, true, false), 'No colours in stock');
  assert.equal(headingText(19, false, true), '19 colours due back');
  assert.equal(headingText(1, false, true), '1 colour due back');
  assert.equal(headingText(0, false, true), 'No colours due back');
  assert.equal(headingText(19, false, false), '19 colours sold out');
  assert.equal(headingText(1, false, false), '1 colour sold out');
});

test('the cart bar says how far the cart is from free shipping', () => {
  const line = (total) =>
    shippingLine(total, 25000, '[amount] more for free NZ shipping', 'Free NZ shipping on this order', nzd);
  assert.equal(line(4014), '$209.86 NZD more for free NZ shipping');
  assert.equal(line(24999), '$0.01 NZD more for free NZ shipping');
  assert.equal(line(25000), 'Free NZ shipping on this order');
  assert.equal(line(25001), 'Free NZ shipping on this order');
});

test('no shipping line without a sentence, a threshold or a way to write money', () => {
  assert.equal(shippingLine(4014, 25000, '', 'Free', nzd), '');
  assert.equal(shippingLine(4014, 25000, '  ', 'Free', nzd), '');
  assert.equal(shippingLine(25000, 25000, '[amount] more', '', nzd), '');
  assert.equal(shippingLine(4014, 0, '[amount] more', 'Free', nzd), '');
  assert.equal(shippingLine(4014, NaN, '[amount] more', 'Free', nzd), '');
  assert.equal(shippingLine(4014, 25000, '[amount] more', 'Free', null), '');
  assert.equal(shippingLine(4014, 25000, undefined, undefined, nzd), '');
});

const view = (colour, format, quantities, failure, wantOuter = false) =>
  plain(cellView(colour, { format, formats, wantOuter, line: 'ColorFill' }, quantities || {}, failure));

test('the plus names the colour, and the quantity once some are in the cart', () => {
  assert.deepEqual(view(lightStone, 'tube'), {
    kind: 'add',
    quantity: 0,
    name: 'Add ColorFill Light Stone, CF436',
    maxed: false,
    message: '',
  });
  const two = view(lightStone, 'kit', { 11: 3, 12: 2 });
  assert.equal(two.quantity, 2);
  // Starts with what the button shows (WCAG 2.5.3).
  assert.equal(two.name, '2 in cart, add ColorFill Light Stone, CB436');
});

test('the quantity counts every pack of the chosen format', () => {
  assert.equal(view(lightStone, 'tube', { 11: 2, 13: 1, 12: 5 }).quantity, 3);
});

test('a sold-out variant shows a note, not a plus that fails', () => {
  const colour = { ...lightStone, variants: { tube: { ...tube, available: false }, kit } };
  assert.deepEqual(view(colour, 'tube'), { kind: 'note', label: 'Sold out', message: '' });
  assert.equal(view(colour, 'kit').kind, 'add');
});

test('a colour without the chosen format names the format it does come in', () => {
  assert.equal(view({ ...lightStone, variants: { tube } }, 'kit').label, 'Tube only');
  assert.equal(view({ ...lightStone, variants: { kit } }, 'tube').label, 'Boxed kit only');
  assert.equal(view({ ...lightStone, variants: {} }, 'tube').label, 'Sold out');
  // The other format is no use to a buyer who cannot add it either.
  assert.equal(view({ ...lightStone, variants: { tube } }, 'kit', {}, undefined, true).label, 'Sold out');
});

test("a failed add: retry for network errors, the store's reason for a refusal", () => {
  const retry = view(lightStone, 'tube', {}, addFailure(0, null));
  assert.equal(retry.kind, 'add');
  assert.equal(retry.message, 'The cart did not answer. Try again.');
  const refused = addFailure(422, { status: 422, description: 'Cannot add this right now.' });
  assert.deepEqual(plain(refused), { kind: 'refused', message: 'Cannot add this right now.' });
  assert.equal(view(lightStone, 'tube', {}, refused).message, 'Cannot add this right now.');
});

test('once the cart holds all there is, the quantity stays and the reason shows', () => {
  const colour = { ...lightStone, variants: { tube: { ...tube, maxed: true }, kit } };
  const failure = addFailure(422, { description: 'The maximum quantity of this item is already in your cart.' });
  assert.deepEqual(view(colour, 'tube', { 11: 2 }, failure), {
    kind: 'add',
    quantity: 2,
    name: '2 in cart, no more in stock, ColorFill Light Stone, CF436',
    maxed: true,
    message: 'No more in stock',
  });
  assert.equal(view(colour, 'kit', { 11: 2 }).maxed, false);
});

test('the price beside the heading is that of the first colour that can be added', () => {
  const walnut = { name: 'Walnut', variants: { tube: { ...tube, id: 21, price: '$9.00 NZD', available: false } } };
  assert.equal(leadVariant([walnut, lightStone], 'tube', false).price, '$13.38 NZD');
  assert.equal(leadVariant([walnut, lightStone], 'kit', false).price, '$17.35 NZD');
  assert.equal(leadVariant([walnut], 'tube', false), null);
  assert.equal(leadVariant([], 'tube', false), null);
});

test('a remembered format counts only while the page offers it', () => {
  assert.equal(storedFormat('kit', formats, 'tube'), 'kit');
  assert.equal(storedFormat('one', formats, 'tube'), 'tube');
  assert.equal(storedFormat(null, formats, 'tube'), 'tube');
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

test('cart quantities add up lines of the same variant', () => {
  assert.deepEqual(
    plain(
      cartQuantities([
        { variant_id: 11, quantity: 2 },
        { variant_id: 12, quantity: 1 },
        { variant_id: 11, quantity: 3 },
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
