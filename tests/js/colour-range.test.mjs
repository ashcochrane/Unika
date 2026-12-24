import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs).
const sandbox = { module: { exports: {} }, AbortController, setTimeout, clearTimeout };
vm.runInNewContext(readFileSync(new URL('../../assets/colour-range.js', import.meta.url), 'utf8'), sandbox);
const {
  matchesFilter,
  variantFor,
  cellView,
  headingText,
  leadVariant,
  canAdd,
  entriesFor,
  sellOut,
  insideHold,
  shippingLine,
  storedFormat,
  inCartText,
  addAnswered,
  wasAdded,
  addedLate,
  stillMaxed,
  toCents,
} = sandbox.module.exports;
// The refusal classifier is shared with the matchers, in unika-colour.js.
const shared = { module: { exports: {} }, AbortController, setTimeout, clearTimeout };
vm.runInNewContext(readFileSync(new URL('../../assets/unika-colour.js', import.meta.url), 'utf8'), shared);
const { addFailure, cartQuantities, request, readCart } = shared.module.exports;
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

// Liquid sends, per format, the one variant this buyer adds; packs are all of
// the format's variants (its Single and its Outer).
const tubePacks = [
  { id: 11, title: 'single' },
  { id: 13, title: 'outer of 9' },
];
const kitPacks = [
  { id: 12, title: 'single' },
  { id: 14, title: 'outer of 10' },
];
const tube = {
  id: 11,
  packs: tubePacks,
  code: 'CF436',
  price: '$13.38 NZD',
  pack: 'each',
  outer: false,
  available: true,
};
const kit = {
  id: 12,
  packs: kitPacks,
  code: 'CB436',
  price: '$17.35 NZD',
  pack: 'each',
  outer: false,
  available: true,
};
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

test('a threshold with cents is met to the cent', () => {
  // 1.15 * 100 is 114.99999999999999 and 19.99 * 100 is 1998.9999999999998.
  const line = (total, dollars) => shippingLine(total, toCents(dollars), '[amount] more', 'Free', nzd);
  assert.equal(line(1998, '19.99'), '$0.01 NZD more');
  assert.equal(line(1999, '19.99'), 'Free');
  assert.equal(toCents('250'), 25000);
  assert.equal(toCents('1.15'), 115);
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
    others: '',
    name: 'Add ColorFill Light Stone, CF436',
    note: '',
    maxed: false,
    message: '',
  });
  const two = view(lightStone, 'kit', { 11: 3, 12: 2 });
  assert.equal(two.quantity, 2);
  // Starts with what the button shows (WCAG 2.5.3).
  assert.equal(two.name, '2 in cart, add ColorFill Light Stone, CB436');
});

test('the button counts the variant it adds; other packs are named beside it', () => {
  const both = view(lightStone, 'tube', { 11: 1, 13: 1, 12: 5 });
  assert.equal(both.quantity, 1);
  assert.equal(both.others, 'plus 1 outer of 9 in cart');
  assert.equal(both.name, '1 in cart, plus 1 outer of 9 in cart, add ColorFill Light Stone, CF436');
  // The line follows the Format control.
  const kits = view(lightStone, 'kit', { 11: 1, 13: 1, 12: 5 });
  assert.equal(kits.quantity, 5);
  assert.equal(kits.others, '');
});

test('an Outer alone leaves the button a plus', () => {
  const outer = view(lightStone, 'tube', { 13: 2 });
  assert.equal(outer.quantity, 0);
  assert.equal(outer.others, '2 outers of 9 in cart');
  assert.equal(outer.name, '2 outers of 9 in cart, add ColorFill Light Stone, CF436');
});

test('a buyer of outers counts outers, with Singles named beside them', () => {
  const colour = { ...lightStone, variants: { tube: tubeOuter } };
  const mixed = view(colour, 'tube', { 11: 3, 13: 2 }, undefined, true);
  assert.equal(mixed.quantity, 2);
  assert.equal(mixed.others, 'plus 3 singles in cart');
});

test('a colour whose Single is sold out still says what the cart holds', () => {
  const colour = { ...lightStone, variants: { tube: { ...tube, available: false } } };
  assert.equal(view(colour, 'tube', { 13: 1 }).others, '1 outer of 9 in cart');
});

test('what is spoken after an add is what the button and its line show', () => {
  assert.equal(inCartText(tube, { 11: 1 }), '1 in cart');
  assert.equal(inCartText(tube, { 11: 1, 13: 1 }), '1 in cart, plus 1 outer of 9 in cart');
  const three = { ...tube, packs: tubePacks.concat({ id: 15, title: 'pack of 12' }) };
  assert.equal(inCartText(three, { 11: 1, 13: 1, 15: 2 }), '1 in cart, plus 1 outer of 9 and 2 packs of 12 in cart');
  assert.equal(inCartText(tube, {}), '');
});

test('a sold-out variant shows a note, not a plus that fails', () => {
  const colour = { ...lightStone, variants: { tube: { ...tube, available: false } } };
  assert.deepEqual(view(colour, 'tube'), { kind: 'note', label: 'Sold out', others: '', message: '' });
  // Refused while the page was open, with the other format still to be had.
  const kitLeft = { ...lightStone, variants: { tube: { ...tube, available: false }, kit } };
  assert.equal(view(kitLeft, 'tube').label, 'Boxed kit only');
  assert.equal(view(kitLeft, 'kit').kind, 'add');
  const none = { ...lightStone, variants: { tube: { ...tube, available: false }, kit: { ...kit, available: false } } };
  assert.equal(view(none, 'tube').label, 'Sold out');
  assert.deepEqual([kitLeft, none].map(canAdd), [true, false]);
});

// What Liquid sends for a colour whose Single is gone (snippets/buyer-colour-state.liquid).
const outerLeft = { ...tubeOuter, note: 'outer of 9 only', adds: 'outer of 9' };
const kitOuterLeft = {
  ...kit,
  id: 14,
  price: '$151.07 NZD',
  outer: true,
  note: 'outer of 10 only',
  adds: 'outer of 10',
};
const kitInstead = { ...kit, pack: 'per boxed kit', note: 'boxed kit only', adds: 'boxed kit' };

test('a colour left only in another pack is added as that pack, and says so', () => {
  const colour = { ...lightStone, variants: { tube: outerLeft, kit: outerLeft } };
  const shown = view(colour, 'tube');
  assert.equal(shown.kind, 'add');
  assert.equal(shown.note, 'outer of 9 only');
  assert.equal(shown.name, 'Add ColorFill Light Stone, CF436, outer of 9');
  assert.equal(view(colour, 'tube', { 13: 1 }).name, '1 in cart, add ColorFill Light Stone, CF436, outer of 9');
});

test('a colour left only as a boxed kit is added as that, under Tube too', () => {
  const colour = { ...lightStone, variants: { tube: kitInstead, kit } };
  assert.equal(view(colour, 'tube').name, 'Add ColorFill Light Stone, CB436, boxed kit');
  assert.equal(view(colour, 'kit').note, '');
  assert.equal(view(colour, 'kit').name, 'Add ColorFill Light Stone, CB436');
});

test('the price beside the heading is never that of a pack standing in', () => {
  const colour = { ...lightStone, variants: { tube: outerLeft } };
  assert.equal(leadVariant([colour, lightStone], 'tube', false).price, '$13.38 NZD');
  assert.equal(leadVariant([colour], 'tube', false), null);
});

test('a variant offered under both formats is refused under both', () => {
  const colour = { ...lightStone, variants: { tube: { ...kitInstead }, kit: { ...kit } } };
  assert.equal(entriesFor(colour, 12).length, 2);
  assert.equal(entriesFor(colour, 11).length, 0);
});

test('a sold-out refusal shows what a fresh page would: the pack left, at its own price', () => {
  // Left as sent by Liquid: every format's entry carries what stands in for it.
  const colour = { ...lightStone, variants: { tube: { ...tube, standIn: { ...outerLeft } }, kit: { ...kit } } };
  sellOut(colour, 11);
  const { notice, ...entry } = plain(colour.variants.tube);
  assert.deepEqual(entry, outerLeft);
  assert.equal(view(colour, 'tube').kind, 'add');
  assert.equal(view(colour, 'tube').note, 'outer of 9 only');
  assert.equal(view(colour, 'tube').name, 'Add ColorFill Light Stone, CF436, outer of 9');
  assert.equal(canAdd(colour), true);
  assert.equal(colour.variants.kit.available, true);
  // The stand-in going too leaves the note as it was before there was one.
  sellOut(colour, 13);
  assert.equal(view(colour, 'tube').label, 'Boxed kit only');
});

test('a pack swapped in says so under the cell; the same pack on a fresh page does not', () => {
  const colour = {
    ...lightStone,
    variants: { tube: { ...tube, standIn: { ...outerLeft } }, kit: { ...kit, standIn: { ...kitOuterLeft } } },
  };
  sellOut(colour, 11);
  const said = 'That pack has sold out. The plus now adds an outer of 9, $104.87 NZD.';
  assert.equal(view(colour, 'tube').message, said);
  assert.equal(view(colour, 'kit').message, '');
  sellOut(colour, 12);
  assert.equal(view(colour, 'kit').message, 'That pack has sold out. The plus now adds an outer of 10, $151.07 NZD.');
  assert.equal(view({ ...lightStone, variants: { tube: { ...outerLeft } } }, 'tube').message, '');
  // What is said of the pack now shown comes first.
  assert.equal(view(colour, 'tube', {}, addFailure(0, null)).message, addFailure(0, null).message);
  sellOut(colour, 13);
  assert.equal(view(colour, 'tube').message, '');
  const boxed = { ...lightStone, variants: { tube: { ...tube, standIn: { ...kitInstead } } } };
  sellOut(boxed, 11);
  assert.match(view(boxed, 'tube').message, /now adds a boxed kit, \$17\.35 NZD\.$/);
});

test('a press inside the hold is dropped, one after it is not', () => {
  assert.equal(insideHold(2500, 1000), true);
  assert.equal(insideHold(2500, 2499), true);
  assert.equal(insideHold(2500, 2500), false);
  assert.equal(insideHold(undefined, 1000), false);
  assert.equal(insideHold(0, 1000), false);
});

test('a sold-out refusal with nothing to stand in says sold out', () => {
  const colour = { ...lightStone, variants: { tube: { ...tube } } };
  sellOut(colour, 11);
  assert.equal(view(colour, 'tube').label, 'Sold out');
  assert.equal(canAdd(colour), false);
});

test('a variant already refused never stands in for another', () => {
  const colour = {
    ...lightStone,
    variants: { tube: { ...tube, standIn: { ...kitInstead } }, kit: { ...kit } },
  };
  sellOut(colour, 12);
  sellOut(colour, 11);
  assert.equal(view(colour, 'tube').label, 'Sold out');
  assert.equal(canAdd(colour), false);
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
  assert.equal(retry.message, 'The cart did not answer. Check your cart before trying again.');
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
    others: '',
    name: '2 in cart, no more in stock, ColorFill Light Stone, CF436',
    note: '',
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

test('a range of one format ignores a remembered one it does not have', () => {
  const [tubeFormat, kitFormat] = formats;
  assert.equal(storedFormat('kit', [tubeFormat], 'tube'), 'tube');
  assert.equal(storedFormat('tube', [kitFormat], 'kit'), 'kit');
  const tubeOnly = { ...lightStone, variants: { tube } };
  const kitOnly = { ...lightStone, variants: { kit } };
  assert.equal(view(tubeOnly, storedFormat('kit', [tubeFormat], 'tube')).kind, 'add');
  assert.equal(view(kitOnly, storedFormat('tube', [kitFormat], 'kit')).kind, 'add');
});

test('a lost reply counts as an add when the cart went up', () => {
  assert.equal(wasAdded({ ok: true, status: 200, body: { items: [] } }, 0, 0), true);
  assert.equal(wasAdded({ ok: false, status: 0 }, 1, 2), true);
  assert.equal(wasAdded({ ok: false, status: 502 }, 0, 1), true);
  assert.equal(wasAdded({ ok: false, status: 0 }, 1, 1), false);
  // A refusal is an answer: the count may only have been out of date.
  assert.equal(wasAdded({ ok: false, status: 422 }, 1, 2), false);
});

test('a lost reply is never an add when the cart was not known before it', () => {
  // The first cart read failed: the 3 may have been there all along.
  assert.equal(wasAdded({ ok: false, status: 0 }, null, 3), false);
  assert.equal(wasAdded({ ok: true, status: 200, body: { items: [] } }, null, 3), true);
});

test('a 200 that is not JSON, such as a login page, is no answer: the cart decides', () => {
  const page = { ok: true, status: 200, body: null };
  assert.equal(addAnswered(page), false);
  assert.equal(addAnswered({ ok: true, status: 200, body: { items: [] } }), true);
  assert.equal(addAnswered({ ok: false, status: 422, body: { description: 'x' } }), false);
  assert.equal(wasAdded(page, 1, 1), false);
  assert.equal(wasAdded(page, 1, 2), true);
  assert.equal(wasAdded(page, null, 3), false);
  assert.equal(addFailure(page.status, page.body).kind, 'retry');
});

test('an add that lands after its reply was lost clears the message', () => {
  const lost = { ...addFailure(0, null), before: 1 };
  assert.equal(addedLate(lost, 2), true);
  assert.equal(addedLate(lost, 1), false);
  assert.equal(addedLate(lost, 0), false);
  assert.equal(addedLate({ ...lost, before: null }, 3), false);
  assert.equal(addedLate(undefined, 3), false);
  // The store's own refusal stands whatever the count does.
  assert.equal(addedLate({ ...addFailure(422, { description: 'Cannot add this.' }), before: 1 }, 2), false);
});

test('a colour with no code leaves no stray comma', () => {
  const bare = { ...lightStone, codes: [''], variants: { tube: { ...tube, code: '' } } };
  assert.equal(view(bare, 'tube', {}).name, 'Add ColorFill Light Stone');
});

test('no more in stock holds until the cart holds fewer', () => {
  const maxed = { ...tube, maxed: true, maxedAt: 5 };
  assert.equal(stillMaxed(maxed, { 11: 5 }), true);
  assert.equal(stillMaxed(maxed, { 11: 4 }), false);
  assert.equal(stillMaxed(maxed, {}), false);
  assert.equal(stillMaxed(tube, { 11: 5 }), false);
});

test('a request that never answers is given up, and one that does is read', async () => {
  const hangs = (url, options) =>
    new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  assert.deepEqual(plain(await request(hangs, '/cart.js', {}, 10)), { status: 0, ok: false, body: null });
  // The body can hang after the headers have come.
  const halfway = (url, options) => Promise.resolve({ status: 200, ok: true, json: () => hangs(url, options) });
  assert.deepEqual(plain(await request(halfway, '/cart.js', {}, 10)), { status: 0, ok: false, body: null });
  const answers = () => Promise.resolve({ status: 200, ok: true, json: () => Promise.resolve({ item_count: 1 }) });
  assert.deepEqual(plain(await request(answers, '/cart.js', {}, 10)), {
    status: 200,
    ok: true,
    body: { item_count: 1 },
  });
  const page = () =>
    Promise.resolve({ status: 502, ok: false, json: () => Promise.reject(new SyntaxError('not JSON')) });
  assert.deepEqual(plain(await request(page, '/cart.js', {}, 10)), { status: 502, ok: false, body: null });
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
  // Not a sentence Shopify's cart gives, and as the theme words it (a step of
  // 9) more can be added: the reason shows and Add stays.
  assert.equal(kind('You can only add this item in increments of 9'), 'refused');
  assert.equal(addFailure(422, null).message, 'This colour cannot be added right now.');
  assert.equal(addFailure(500, { description: 'x' }).kind, 'retry');
  assert.equal(addFailure(0, null).kind, 'retry');
});

test('an answer lost after the grid has left the page starts no timer', () => {
  let Range = null;
  let timers = 0;
  const window = {
    UnikaColour: shared.module.exports,
    setTimeout: () => (timers += 1),
    clearTimeout() {},
  };
  vm.runInNewContext(readFileSync(new URL('../../assets/colour-range.js', import.meta.url), 'utf8'), {
    window,
    console: { error() {} },
    HTMLElement: class {},
    customElements: { get: () => undefined, define: (name, element) => (Range = element) },
  });
  const lose = (isConnected) => {
    const grid = Object.assign(Object.create(Range.prototype), {
      isConnected,
      cartKnown: true,
      quantities: {},
      failures: {},
      announce() {},
    });
    grid.refused({ status: 0, body: null }, 0, { variants: {} }, { id: 11 }, 'Light Stone', () => {});
    return grid.failures[11].kind;
  };
  assert.equal(lose(false), 'retry');
  assert.equal(timers, 0);
  assert.equal(lose(true), 'retry');
  assert.equal(timers, 1);
});

test('a swap holds its own button for a moment, says what the plus now adds, and lets go when the grid leaves', () => {
  let Range = null;
  const timers = new Map();
  let next = 0;
  const window = {
    UnikaColour: shared.module.exports,
    setTimeout: (run) => (timers.set(++next, run), next),
    clearTimeout: (id) => timers.delete(id),
    removeEventListener() {},
  };
  vm.runInNewContext(readFileSync(new URL('../../assets/colour-range.js', import.meta.url), 'utf8'), {
    window,
    document: { removeEventListener() {} },
    console: { error() {} },
    HTMLElement: class {},
    customElements: { get: () => undefined, define: (name, element) => (Range = element) },
  });
  const make = () => {
    const button = {
      dataset: {},
      attributes: {},
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
      removeAttribute(name) {
        delete this.attributes[name];
      },
    };
    const colour = {
      ...lightStone,
      cell: { querySelector: () => button },
      variants: { tube: { ...tube, standIn: { ...outerLeft } } },
    };
    const said = [];
    const posts = [];
    const grid = Object.assign(Object.create(Range.prototype), {
      isConnected: true,
      format: 'tube',
      wantOuter: false,
      failures: {},
      quantities: {},
      holds: new Set(),
      inStock: [colour],
      announce: (text) => said.push(text),
      renderColour: () => {},
      removeEventListener() {},
    });
    Object.defineProperty(grid, 'queue', { get: () => Promise.resolve(), set: () => posts.push(1) });
    const refusal = { status: 422, body: { description: 'Brown is already sold out.' } };
    grid.refused(refusal, 0, colour, colour.variants.tube, 'Light Stone CF436', () => {});
    return { button, colour, grid, said, posts };
  };

  const one = make();
  assert.deepEqual(one.said, [
    'Light Stone CF436: That pack has sold out. The plus now adds an outer of 9, $104.87 NZD.',
  ]);
  assert.equal(one.button.dataset.state, 'busy');
  assert.equal(one.button.attributes['aria-disabled'], 'true');
  one.grid.add(one.colour, one.button);
  assert.equal(one.posts.length, 0);
  timers.forEach((run) => run());
  timers.clear();
  assert.equal(one.button.dataset.state, undefined);

  const two = make();
  two.grid.disconnectedCallback();
  assert.equal(timers.size, 0);
  assert.equal(two.button.dataset.state, undefined);
  assert.equal(two.button.attributes['aria-disabled'], undefined);

  // Once the stand-in is in the cart there is nothing left to explain.
  const three = make();
  assert.notEqual(three.colour.variants.tube.notice, undefined);
  three.grid.added('Light Stone', three.colour.variants.tube);
  assert.equal(three.colour.variants.tube.notice, undefined);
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

test('readCart: asks for the cart itself, never a stored copy', async () => {
  let asked;
  const fetcher = async (url, options) => {
    asked = { url, cache: options.cache };
    return { ok: true, status: 200, json: async () => ({ items: [] }) };
  };
  assert.equal((await readCart(fetcher, '/en-au/', 1000)).ok, true);
  assert.deepEqual(asked, { url: '/en-au/cart.js', cache: 'no-store' });
});
