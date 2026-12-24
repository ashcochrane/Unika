import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs).
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/trade-order-pad.js', import.meta.url), 'utf8'), sandbox);
const { settleOrder, orderMessage, matchesSearch } = sandbox.module.exports;
const plain = (value) => JSON.parse(JSON.stringify(value));

const black = { id: 1, quantity: 1, name: 'ColorFill Black, Tube 25g / Single' };
const brown = { id: 2, quantity: 2, name: 'ColorFill Brown, Boxed kit 25g / Outer of 10' };
const extra = { id: 3, quantity: 3, name: 'Compact Bolt, 12 Bolts' };
const split = (asked, before, after) => plain(settleOrder(asked, before, after)).map((l) => [l.id, l.added, l.left]);

test('order pad: a 422 that kept the good line and part of the short one leaves only the rest', () => {
  // What Shopify did on 24 December 2026: 422, "Only 1 item was added to your
  // cart due to availability.", with one of each in the cart, in either order.
  const reason = 'Only 1 item was added to your cart due to availability.';
  assert.deepEqual(split([black, brown], {}, { 1: 1, 2: 1 }), [
    [1, 1, 0],
    [2, 1, 1],
  ]);
  const message = orderMessage(settleOrder([black, brown], {}, { 1: 1, 2: 1 }), reason, [{ ...brown, quantity: 1 }]);
  assert.equal(
    message,
    'Not added: 1 x ColorFill Brown, Boxed kit 25g / Outer of 10.\n' +
      'Added to your cart: 1 x ColorFill Black, Tube 25g / Single; 1 x ColorFill Brown, Boxed kit 25g / Outer of 10.\n' +
      'What is not in your cart is still filled in on the list.',
  );
});

test('order pad: a refusal that added nothing keeps every quantity and says so', () => {
  const lines = settleOrder([black, brown], { 1: 4 }, { 1: 4 });
  assert.deepEqual(
    plain(lines).map((l) => l.left),
    [1, 2],
  );
  assert.equal(
    orderMessage(lines, 'X is already sold out.', [black, brown]),
    'Nothing was added to your cart. X is already sold out.',
  );
});

test('order pad: what the cart held before is not taken for this order', () => {
  assert.deepEqual(split([black, brown], { 1: 5, 2: 1 }, { 1: 6, 2: 1 }), [
    [1, 1, 0],
    [2, 0, 2],
  ]);
  const message = orderMessage(
    settleOrder([black, brown], { 1: 5, 2: 1 }, { 1: 6, 2: 1 }),
    'The maximum quantity of this item is already in your cart.',
    [brown],
  );
  assert.match(message, /\nAdded to your cart: 1 x ColorFill Black/);
  assert.match(message, /^Not added: 2 x ColorFill Brown/);
  assert.match(message, /The maximum quantity of this item is already in your cart\./);
});

test('order pad: a lost reply after the whole order went in leaves nothing to add or say', () => {
  const lines = settleOrder([black, brown], { 2: 1 }, { 1: 1, 2: 3 });
  assert.ok(plain(lines).every((l) => l.left === 0));
  assert.equal(orderMessage(lines, 'The cart did not answer.', []), '');
});

test('order pad: a cart that rose by more than was asked, or fell, never gives a negative line', () => {
  assert.deepEqual(split([black, brown], { 2: 3 }, { 1: 9, 2: 1 }), [
    [1, 1, 0],
    [2, 0, 2],
  ]);
});

test('order pad: lines typed after the order was sent keep the buyer here and are named', () => {
  // The whole order went in, then C was typed.
  const whole = settleOrder([black], {}, { 1: 1 });
  assert.equal(
    orderMessage(whole, '', [extra]),
    'Not sent yet: 3 x Compact Bolt, 12 Bolts.\n' +
      'Added to your cart: 1 x ColorFill Black, Tube 25g / Single.\n' +
      'What is not in your cart is still filled in on the list.',
  );
  // More of the same line typed while it was being sent.
  assert.match(orderMessage(whole, '', [{ ...black, quantity: 4 }]), /^Not sent yet: 4 x ColorFill Black/);
  // Part refused as well: each line is in one list only.
  const part = settleOrder([black, brown], {}, { 1: 1, 2: 1 });
  const message = orderMessage(part, 'Only 1 item was added.', [{ ...brown, quantity: 1 }, extra]);
  assert.match(message, /^Not added: 1 x ColorFill Brown[^;]*\.\nNot sent yet: 3 x Compact Bolt, 12 Bolts\.\nAdded/);
  // Nothing went in, and more was typed.
  const none = settleOrder([black], {}, {});
  assert.match(
    orderMessage(none, 'X is sold out.', [black, extra]),
    /^Nothing was added to your cart\. X is sold out\.\nNot sent yet: 3 x Compact/,
  );
});

test('order pad: a refused line the buyer has since cleared is not said to be on the list', () => {
  const lines = settleOrder([black, brown], {}, { 1: 1 });
  assert.doesNotMatch(orderMessage(lines, '', []), /still filled in/);
});

test('order pad search: every word, in any order, over the shown and the stored title', () => {
  const tube = 'colorfill – black colorfill black tube 25g / single 71101338-cf402-1';
  const seal = 'topseal cartridge - anthracite topseal cartridge anthracite 290ml / 12 71101212-ts290012-12';
  for (const query of ['colorfill black', 'Black ColorFill', 'colorfill – black', 'cf402', '  black  tube ', '']) {
    assert.equal(matchesSearch(tube, query), true, query);
  }
  assert.equal(matchesSearch(seal, 'topseal anthracite'), true);
  assert.equal(matchesSearch(seal, 'topseal black'), false);
  assert.equal(matchesSearch(tube, 'nothing here'), false);
});

test('order pad search: a short number finds packs, not every code with those digits in it', () => {
  assert.equal(matchesSearch('compact bolt 12 bolts 711-cb-1', '12'), true);
  assert.equal(matchesSearch('colorfill black tube 25g / single 71101298-cf319', '12'), false);
  assert.equal(matchesSearch('colorfill black tube 25g / single 71101298-cf319', '25'), true);
  assert.equal(matchesSearch('colorfill black tube 25g / single 71101298-cf319', '319'), true);
});

test('order pad: with no answer and nothing in the cart yet, it says to look before trying again', () => {
  const lines = settleOrder([black], {}, {});
  assert.equal(
    orderMessage(lines, 'The cart did not answer. Check your cart before trying again.', [black], true),
    'Nothing from this order is in your cart yet. The cart did not answer. Check your cart before trying again.',
  );
});

/* ---------- The whole script, on a pad with one row ---------- */

function load(file, globals) {
  const box = { module: { exports: {} }, ...globals };
  vm.runInNewContext(readFileSync(new URL('../../assets/' + file, import.meta.url), 'utf8'), box);
  return box.module.exports;
}

// taken: whether the store takes the order. status: its answer, 0 for none.
async function order({ taken, status }) {
  const log = [];
  const held = {};
  const element = (extra) => ({
    dataset: {},
    hidden: true,
    disabled: false,
    textContent: '',
    classList: { toggle() {} },
    setAttribute() {},
    removeAttribute() {},
    addEventListener(type, handler) {
      this['on' + type] = handler;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    ...extra,
  });
  const input = element({
    value: '2',
    dataset: { variantId: '7', name: 'Compact Bolt', price: '100' },
    checkValidity: () => true,
    closest: () => ({ querySelector: () => null }),
  });
  const form = element();
  const error = element();
  const parts = {
    '[data-order-pad-form]': form,
    '[data-order-pad-submit]': element(),
    '[data-order-pad-error]': error,
  };
  const root = element({
    dataset: { cartAddUrl: '/cart/add', cartUrl: '/cart', currency: 'NZD', locale: 'en' },
    querySelector: (selector) => parts[selector] || null,
    querySelectorAll: (selector) => (selector === '[data-order-pad-qty]' ? [input] : []),
  });
  const setTimer = (handler, ms) => (ms < 10000 ? setImmediate(handler) : 0);
  const window = {
    UnikaColour: load('unika-colour.js', { AbortController, setTimeout: setTimer, clearTimeout() {} }),
    refreshCartCount: () => log.push('count'),
    setTimeout: setTimer,
    location: {
      set href(url) {
        log.push('to ' + url);
      },
    },
    async fetch(url) {
      if (url === '/cart.js') {
        const items = Object.keys(held).map((id) => ({ variant_id: Number(id), quantity: held[id] }));
        return { ok: true, status: 200, json: async () => ({ items }) };
      }
      if (taken) held[7] = 2;
      if (!status) throw new TypeError('network');
      return { ok: status === 200, status, json: async () => ({}) };
    },
  };
  vm.runInNewContext(readFileSync(new URL('../../assets/trade-order-pad.js', import.meta.url), 'utf8'), {
    window,
    document: { querySelector: () => root },
    console: { error() {} },
    Intl,
  });
  form.onsubmit({ preventDefault() {} });
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  return { log, error };
}

test('order pad: the header count is asked for before the pad leaves for the cart', async () => {
  const { log } = await order({ taken: true, status: 200 });
  assert.deepEqual(log, ['count', 'to /cart']);
});

test('order pad: a lost order is not called refused, and the buyer is told to look first', async () => {
  const { log, error } = await order({ taken: false, status: 0 });
  assert.deepEqual(log, ['count']);
  assert.equal(
    error.textContent,
    'Nothing from this order is in your cart yet. The cart did not answer. Check your cart before trying again.',
  );
});
