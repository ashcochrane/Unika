import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme scripts, run as classic scripts (see unika-colour.test.mjs).
function load(file) {
  const sandbox = { module: { exports: {} } };
  vm.runInNewContext(readFileSync(new URL('../../assets/' + file, import.meta.url), 'utf8'), sandbox);
  return sandbox.module.exports;
}
const { addFailure } = load('unika-colour.js');
const { addView } = load('colour-matcher-cart.js');
// Objects made inside the sandbox have another realm's prototype; copy them out.
const view = (variant, failure) => JSON.parse(JSON.stringify(addView(variant, failure)));

const inStock = { id: 11, available: true };
const refuse = (description) => addFailure(422, { status: 422, message: 'Cart Error', description });

test('matcher Add: an available colour with no failure can be added', () => {
  assert.deepEqual(view(inStock), { label: 'Add', state: '', disabled: false, title: '', message: '' });
  assert.equal(
    view({ ...inStock, title: 'ColorFill – Black', price: '$13.38 NZD' }).title,
    'Add ColorFill – Black — $13.38 NZD',
  );
});

test('matcher Add: a product with no stock is Sold out, no product is Not stocked', () => {
  const soldOut = view({ id: 12, available: false });
  assert.equal(soldOut.label, 'Sold out');
  assert.equal(soldOut.disabled, true);
  const none = view(undefined);
  assert.equal(none.title, 'Not stocked');
  assert.equal(none.disabled, true);
});

test("matcher Add: a stock refusal shows the store's sentence and stays disabled", () => {
  const sentence = "You can't add more ColorFill – Brown - Tube 25g / Single to the cart.";
  assert.deepEqual(view(inStock, refuse(sentence)), {
    label: 'No more in stock',
    state: 'error',
    disabled: true,
    title: '',
    message: sentence,
  });
  const soldOut = view(inStock, refuse("The product 'ColorFill – Brown' is already sold out."));
  assert.equal(soldOut.label, 'Sold out');
  assert.equal(soldOut.disabled, true);
  assert.equal(soldOut.message, "The product 'ColorFill – Brown' is already sold out.");
});

test('matcher Add: a network or server failure keeps Try again and can be pressed', () => {
  for (const failure of [addFailure(0, null), addFailure(503, null)]) {
    const failed = view(inStock, failure);
    assert.equal(failed.label, 'Try again');
    assert.equal(failed.disabled, false);
    assert.equal(failed.message, '');
  }
});

test('matcher Add: any other refusal gives its reason and leaves Add', () => {
  const refused = view(inStock, refuse('This item is not available in your market.'));
  assert.equal(refused.label, 'Add');
  assert.equal(refused.disabled, false);
  assert.equal(refused.message, 'This item is not available in your market.');
});
