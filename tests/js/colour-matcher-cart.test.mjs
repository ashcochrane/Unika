import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme scripts, run as classic scripts (see unika-colour.test.mjs).
function load(file, globals) {
  const sandbox = { module: { exports: {} }, ...globals };
  vm.runInNewContext(readFileSync(new URL('../../assets/' + file, import.meta.url), 'utf8'), sandbox);
  return sandbox.module.exports;
}
const { addFailure } = load('unika-colour.js');
const { addView } = load('colour-matcher-cart.js');
// Objects made inside the sandbox have another realm's prototype; copy them out.
const view = (variant, failure, phase) => JSON.parse(JSON.stringify(addView(variant, failure, phase)));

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
  assert.equal(none.label, 'Not stocked');
  assert.equal(none.disabled, true);
});

test('matcher Add: a code with no variant this buyer may add offers nothing and says why truly', () => {
  // An outers-only buyer: the colour may well be stocked, in Singles.
  const none = JSON.parse(JSON.stringify(addView(undefined, undefined, '', 'Not sold in outers')));
  // As the button's own text: a title is never seen on a touch screen.
  assert.equal(none.label, 'Not sold in outers');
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

test('matcher Add: a network or server failure says to check the cart and can be pressed again', () => {
  for (const failure of [addFailure(0, null), addFailure(503, null)]) {
    const failed = view(inStock, failure);
    assert.equal(failed.label, 'Try again');
    assert.equal(failed.disabled, false);
    assert.equal(failed.message, 'The cart did not answer. Check your cart before trying again.');
  }
});

test('matcher Add: any other refusal gives its reason and leaves Add', () => {
  const refused = view(inStock, refuse('This item is not available in your market.'));
  assert.equal(refused.label, 'Add');
  assert.equal(refused.disabled, false);
  assert.equal(refused.message, 'This item is not available in your market.');
});

test('matcher Add: another pack standing in for the usual one is named with its price before the press', () => {
  const outer = { ...inStock, note: 'Outer of 9, $104.87 NZD' };
  assert.equal(view(outer).label, 'Add');
  assert.equal(view(outer).message, 'Outer of 9, $104.87 NZD');
  assert.equal(view(outer, undefined, 'busy').message, 'Outer of 9, $104.87 NZD');
  assert.match(view(outer, addFailure(0, null)).message, /^The cart did not answer/);
});

test('matcher Add: the accessible name says which pack, too', () => {
  const p = page({ CFA: { id: 1, available: true, note: 'Outer of 9, $104.87 NZD' } });
  assert.equal(p.button.attrs['aria-label'], 'Add ColorFill CFA, Colour A, Outer of 9, $104.87 NZD');
  assert.equal(p.row.line.textContent, 'Outer of 9, $104.87 NZD');
});

/* ---------- The whole script, on a page with one Add button ---------- */

// The home fan reuses one button for every colour, so the script is run here
// as the browser runs it: a fake document with one button whose code changes,
// a cart that answers when told to, and a clock moved by hand.
function page(variants) {
  let now = 0;
  const timers = [];
  const listeners = {};
  const posts = [];
  const events = [];
  const row = {
    line: null,
    querySelector() {
      return this.line;
    },
    appendChild(el) {
      this.line = el;
    },
  };
  const button = {
    dataset: { code: 'CFA' },
    attrs: { 'aria-label': 'Add ColorFill CFA, Colour A' },
    disabled: false,
    textContent: 'Add',
    title: '',
    parentElement: row,
    getAttribute(name) {
      return name in this.attrs ? this.attrs[name] : null;
    },
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
    closest() {
      return this;
    },
  };
  const document = {
    body: { appendChild() {} },
    getElementById: (id) =>
      id === 'ColourMatcherVariants' ? { textContent: JSON.stringify(variants), dataset: {} } : null,
    createElement: () => ({ className: '', textContent: '', hidden: false, setAttribute() {} }),
    querySelectorAll: (selector) => (selector === '.colour-matcher-add' ? [button] : []),
    addEventListener(type, handler) {
      (listeners[type] = listeners[type] || []).push(handler);
    },
    dispatchEvent(event) {
      events.push(event);
      (listeners[event.type] || []).forEach((handler) => handler(event));
      return true;
    },
  };
  const setTimer = (handler, ms) => {
    timers.push({ at: now + ms, handler });
    return timers.length;
  };
  const clearTimer = (id) => {
    if (timers[id - 1]) timers[id - 1].handler = null;
  };
  // The store: what the cart holds, and whether it can be read.
  const cart = { quantities: {}, readable: true, reads: 0 };
  const reply = (status, body, isJson = true) => ({
    ok: status === 200,
    status,
    json: async () => {
      if (!isJson) throw new SyntaxError('not JSON');
      return body;
    },
  });
  const window = {
    UnikaColour: load('unika-colour.js', { AbortController, setTimeout: setTimer, clearTimeout: clearTimer }),
    fetch(url, options) {
      if (url === '/cart.js') {
        cart.reads += 1;
        if (!cart.readable) return Promise.reject(new TypeError('network'));
        const items = Object.entries(cart.quantities).map(([id, quantity]) => ({ variant_id: Number(id), quantity }));
        return Promise.resolve(reply(200, { items }));
      }
      return new Promise((resolve, reject) => {
        const id = JSON.parse(options.body).items[0].id;
        posts.push({ url, id, resolve, reject });
        options.signal.addEventListener('abort', () => reject(new DOMException('gone', 'AbortError')));
      });
    },
    refreshCartCount() {}, // assets/global.js
    addEventListener() {},
    setTimeout: setTimer,
    clearTimeout: clearTimer,
  };
  class FakeEvent {
    constructor(type, init) {
      this.type = type;
      this.detail = init && init.detail;
    }
  }
  vm.runInNewContext(readFileSync(new URL('../../assets/colour-matcher-cart.js', import.meta.url), 'utf8'), {
    window,
    document,
    console: { error() {} },
    requestAnimationFrame() {},
    Event: FakeEvent,
    CustomEvent: FakeEvent,
    MutationObserver: class {
      observe() {}
    },
    Element: class {},
  });
  const settle = async () => {
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  const take = (id) => {
    cart.quantities[id] = (cart.quantities[id] || 0) + 1;
  };
  return {
    button,
    row,
    posts,
    events,
    cart,
    settle,
    take,
    count: (type) => events.filter((event) => event.type === type).length,
    click() {
      if (!button.disabled) (listeners.click || []).forEach((handler) => handler({ target: button }));
      return settle();
    },
    // What assets/swatch-fan.js does when another colour comes to the front.
    // (It also used to clear the last colour's "Added" itself; kept here so
    // the timer test below fails for its own reason against that version.)
    show(code) {
      if (button.dataset.state === 'success') delete button.dataset.state;
      button.dataset.code = code;
      button.dataset.name = 'Add ColorFill ' + code;
      document.dispatchEvent(new FakeEvent('draw.dt'));
    },
    async answer(index, status, body) {
      if (status === 200) take(posts[index].id);
      posts[index].resolve(reply(status, body || {}));
      await settle();
    },
    // The store took the add or not; either way its answer never came.
    async lose(index, taken) {
      if (taken) take(posts[index].id);
      posts[index].reject(new TypeError('network'));
      await settle();
    },
    async answerPage(index, taken) {
      if (taken) take(posts[index].id);
      posts[index].resolve(reply(200, null, false));
      await settle();
    },
    advance(ms) {
      now += ms;
      timers
        .filter((timer) => timer.handler && timer.at <= now)
        .forEach((timer) => {
          const handler = timer.handler;
          timer.handler = null;
          handler();
        });
    },
  };
}

const twoColours = { CFA: { id: 1, available: true }, CFB: { id: 2, available: true } };

test("one button, two colours: the first colour's Added timer cannot reopen the second colour's add", async () => {
  const p = page(twoColours);
  await p.click();
  await p.answer(0, 200);
  assert.equal(p.button.textContent, 'Added');

  p.advance(2300);
  p.show('CFB');
  await p.click();
  assert.equal(p.posts.length, 2);
  assert.equal(p.button.textContent, 'Adding');
  assert.equal(p.button.disabled, true);

  // Colour A's 2.4 s is up while colour B's request is still open.
  p.advance(100);
  assert.equal(p.button.textContent, 'Adding');
  assert.equal(p.button.disabled, true);
  await p.click();
  assert.deepEqual(
    p.posts.map((post) => post.id),
    [1, 2],
  );

  // And B's own Added lasts its whole 2.4 s.
  await p.answer(1, 200);
  assert.equal(p.button.textContent, 'Added');
  p.advance(2300);
  assert.equal(p.button.textContent, 'Added');
  p.advance(100);
  assert.equal(p.button.textContent, 'Add');
  assert.equal(p.button.disabled, false);
});

test('one button, two colours: the button always shows the state of the colour it holds', async () => {
  const p = page(twoColours);
  await p.click();
  assert.equal(p.button.textContent, 'Adding');

  // Another colour comes forward while A is still being added: B can be added.
  p.show('CFB');
  assert.equal(p.button.textContent, 'Add');
  assert.equal(p.button.disabled, false);
  assert.equal(p.button.dataset.state, undefined);

  // Back on A, its request is still open: no second add of A.
  p.show('CFA');
  assert.equal(p.button.textContent, 'Adding');
  assert.equal(p.button.disabled, true);
  await p.click();
  assert.equal(p.posts.length, 1);

  // A is refused while B is showing: B's button is untouched, and the page is told.
  p.show('CFB');
  await p.answer(0, 422, { status: 422, description: "The product 'ColorFill – Colour A' is already sold out." });
  assert.equal(p.button.textContent, 'Add');
  assert.equal(p.button.disabled, false);
  const refused = p.events.find((event) => event.type === 'colour-matcher:refused');
  assert.ok(refused, 'no colour-matcher:refused event');
  assert.equal(refused.detail.code, 'CFA');
  assert.equal(refused.detail.failure.kind, 'soldout');

  // Going back to A shows its refusal.
  p.show('CFA');
  assert.equal(p.button.textContent, 'Sold out');
  assert.equal(p.button.disabled, true);
  assert.equal(p.row.line.textContent, "The product 'ColorFill – Colour A' is already sold out.");
});

test('matcher Add: a colour being added reads Adding, one just added reads Added, both disabled', () => {
  assert.deepEqual(view(inStock, undefined, 'busy'), {
    label: 'Adding',
    state: 'busy',
    disabled: true,
    title: '',
    message: '',
  });
  assert.equal(view(inStock, undefined, 'added').label, 'Added');
  assert.equal(view(inStock, undefined, 'added').state, 'success');
  assert.equal(view(inStock, undefined, 'added').disabled, true);
  // No product, no add: the phase cannot make one.
  assert.equal(view(undefined, undefined, 'busy').label, 'Not stocked');
});

/* ---------- A reply that never comes ---------- */

const CHECK = 'The cart did not answer. Check your cart before trying again.';

test('a lost reply after the cart took it ends Added, with no second add', async () => {
  const p = page(twoColours);
  p.cart.quantities[1] = 4;
  await p.click();
  await p.lose(0, true);
  assert.equal(p.button.textContent, 'Added');
  assert.equal(p.count('colour-matcher:added'), 1);
  assert.equal(p.count('colour-matcher:refused'), 0);
  assert.equal(p.cart.quantities[1], 5);
});

test('an add that never arrived says so beside the button, and the retry adds one', async () => {
  const p = page(twoColours);
  await p.click();
  await p.lose(0, false);
  assert.equal(p.button.textContent, 'Try again');
  assert.equal(p.button.disabled, false);
  assert.equal(p.row.line.textContent, CHECK);
  assert.equal(p.row.line.hidden, false);

  await p.click();
  assert.equal(p.posts.length, 2);
  await p.answer(1, 200);
  assert.equal(p.button.textContent, 'Added');
  assert.equal(p.row.line.hidden, true);
  assert.equal(p.cart.quantities[1], 1);
});

test('an add that lands late is found by the retry, which sends nothing', async () => {
  const p = page(twoColours);
  await p.click();
  await p.lose(0, false);
  p.take(1);
  await p.click();
  assert.equal(p.posts.length, 1);
  assert.equal(p.button.textContent, 'Added');
  assert.equal(p.count('colour-matcher:added'), 1);
});

test('an add that lands late is found without a press too', async () => {
  const p = page(twoColours);
  await p.click();
  await p.lose(0, false);
  p.take(1);
  p.advance(4000);
  await p.settle();
  assert.equal(p.button.textContent, 'Added');
  assert.equal(p.row.line.hidden, true);
  assert.equal(p.posts.length, 1);
});

test('a request that hangs is given up on, and does not stay on Adding', async () => {
  const p = page(twoColours);
  await p.click();
  assert.equal(p.button.textContent, 'Adding');
  p.advance(12000);
  await p.settle();
  assert.equal(p.button.textContent, 'Try again');
  assert.equal(p.row.line.textContent, CHECK);
});

test("a 200 that is not the cart's JSON is no proof: the cart decides", async () => {
  const taken = page(twoColours);
  await taken.click();
  await taken.answerPage(0, true);
  assert.equal(taken.button.textContent, 'Added');

  const lost = page(twoColours);
  await lost.click();
  await lost.answerPage(0, false);
  assert.equal(lost.button.textContent, 'Try again');
  assert.equal(lost.row.line.textContent, CHECK);
  assert.equal(lost.count('colour-matcher:added'), 0);
});

test('while the cart cannot be read nothing is sent, first press or retry', async () => {
  const p = page(twoColours);
  p.cart.readable = false;
  await p.click();
  assert.equal(p.posts.length, 0);
  assert.equal(p.button.textContent, 'Try again');
  assert.equal(p.row.line.textContent, CHECK);

  // Another tab adds one: not this press, which sent nothing.
  p.cart.readable = true;
  p.take(1);
  await p.click();
  assert.equal(p.posts.length, 1);
  await p.lose(0, false);

  p.cart.readable = false;
  await p.click();
  assert.equal(p.posts.length, 1);
  assert.equal(p.button.textContent, 'Try again');
});

test('a lost reply for a colour that has left the front is told to the page and kept for its return', async () => {
  const p = page(twoColours);
  await p.click();
  p.show('CFB');
  await p.lose(0, false);
  assert.equal(p.button.textContent, 'Add');
  const refused = p.events.find((event) => event.type === 'colour-matcher:refused');
  assert.equal(refused.detail.code, 'CFA');
  assert.equal(refused.detail.failure.message, CHECK);
  p.show('CFA');
  assert.equal(p.button.textContent, 'Try again');
  assert.equal(p.row.line.textContent, CHECK);
});
