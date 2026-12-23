import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs). Without
// customElements the element itself is not defined; only the pure functions
// are exported.
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/swatch-fan.js', import.meta.url), 'utf8'), sandbox);
const { wrapOffset, cardState, shortestTarget, springStep, openProgress, hoverIntent } = sandbox.module.exports;

const near = (actual, expected, tolerance, message) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, message || `${actual} is not within ${tolerance} of ${expected}`);

/* ---------- wrapOffset ---------- */

test('wrapOffset is the shortest signed distance round an even ring', () => {
  assert.equal(wrapOffset(0, 0, 22), 0);
  assert.equal(wrapOffset(3, 0, 22), 3);
  assert.equal(wrapOffset(21, 0, 22), -1);
  assert.equal(wrapOffset(0, 21, 22), 1);
  assert.equal(wrapOffset(10, 0, 22), 10);
  assert.equal(wrapOffset(12, 0, 22), -10);
  // Exactly opposite: one end of the range, always the same one.
  assert.equal(wrapOffset(11, 0, 22), -11);
  assert.equal(wrapOffset(0, 11, 22), -11);
});

test('wrapOffset is the shortest signed distance round an odd ring', () => {
  assert.equal(wrapOffset(3, 0, 7), 3);
  assert.equal(wrapOffset(4, 0, 7), -3);
  assert.equal(wrapOffset(6, 0, 7), -1);
  assert.equal(wrapOffset(0, 6, 7), 1);
});

test('wrapOffset takes a fractional position and one that has gone round more than once', () => {
  near(wrapOffset(0, 0.25, 22), -0.25, 1e-12);
  near(wrapOffset(21, 0.25, 22), -1.25, 1e-12);
  near(wrapOffset(2, 45.5, 22), 0.5, 1e-12);
  near(wrapOffset(2, -42.5, 22), 0.5, 1e-12);
  for (let position = -50; position < 50; position += 0.37) {
    for (let i = 0; i < 22; i++) {
      const d = wrapOffset(i, position, 22);
      assert.ok(d >= -11 && d < 11, `offset ${d} out of range`);
    }
  }
});

/* ---------- cardState ---------- */

test('the front card is upright, in front, unshaded, with its whole label', () => {
  const front = cardState(0);
  assert.equal(front.rotate, 0);
  assert.equal(front.depth, 0);
  assert.equal(front.shade, 0);
  assert.equal(front.opacity, 1);
  assert.equal(front.labelOpacity, 1);
});

test('five steps out a card is turned 55 degrees and still visible; six out it is gone at 60', () => {
  // Later colours hang to the right, which is an anticlockwise CSS rotation.
  near(cardState(5).rotate, -55, 1e-9);
  near(cardState(-5).rotate, 55, 1e-9);
  assert.equal(cardState(5).opacity, 1);
  assert.equal(cardState(-5).opacity, 1);
  near(cardState(5).shade, 0.18, 1e-9);
  assert.equal(cardState(6).opacity, 0);
  assert.equal(cardState(-6).opacity, 0);
  near(cardState(6).rotate, -60, 1e-9);
  near(cardState(-6).rotate, 60, 1e-9);
  near(cardState(9).rotate, -60, 1e-9);
  assert.equal(cardState(9).opacity, 0);
});

test('each step is 11 degrees and only the front card shows a label', () => {
  for (let k = 1; k <= 5; k++) {
    near(cardState(k).rotate, -11 * k, 1e-9);
    near(cardState(-k).rotate, 11 * k, 1e-9);
    assert.equal(cardState(k).labelOpacity, 0);
    assert.equal(cardState(-k).labelOpacity, 0);
  }
  // Two labels are never readable at once: half way between two cards both are gone.
  assert.equal(cardState(0.5).labelOpacity, 0);
  assert.equal(cardState(-0.5).labelOpacity, 0);
  assert.ok(cardState(0.2).labelOpacity > 0 && cardState(0.2).labelOpacity < 1);
});

test('depth falls with distance, and at equal distance the left card is above the right one', () => {
  for (let k = 0; k < 10; k++) {
    assert.ok(cardState(k).depth > cardState(k + 1).depth);
    assert.ok(cardState(-k).depth > cardState(-k - 1).depth);
    assert.ok(cardState(-k).depth > cardState(k + 1).depth);
    assert.ok(cardState(k).depth > cardState(-k - 1).depth);
  }
  for (let k = 1; k <= 10; k++) assert.ok(cardState(-k).depth > cardState(k).depth);
});

test('a narrower fan shows fewer cards and hides the rest just past the last one', () => {
  const opts = { visible: 3 };
  near(cardState(3, opts).rotate, -33, 1e-9);
  assert.equal(cardState(3, opts).opacity, 1);
  assert.equal(cardState(4, opts).opacity, 0);
  near(cardState(4, opts).rotate, -38, 1e-9);
});

test('a closed deck has every card upright; opening scales the turn only', () => {
  const closed = cardState(3, { spread: 0 });
  assert.equal(Math.abs(closed.rotate), 0);
  assert.equal(closed.opacity, 1);
  assert.equal(closed.depth, cardState(3).depth);
  near(cardState(3, { spread: 0.5 }).rotate, -16.5, 1e-9);
});

test('card state is continuous in the offset', () => {
  const n = 22;
  // Over 0.01 of a position nothing may move by more than a fraction of what
  // it moves over a whole one. Opacity is checked apart from the handover in
  // front, where it steps on purpose (next test).
  for (let d = -n / 2; d < n / 2 - 0.01; d += 0.01) {
    const a = cardState(d);
    const b = cardState(d + 0.01);
    assert.ok(Math.abs(b.rotate - a.rotate) <= 0.3, `rotate jumps at ${d}`);
    assert.ok(Math.abs(b.depth - a.depth) <= 0.0105, `depth jumps at ${d}`);
    assert.ok(Math.abs(b.shade - a.shade) <= 0.0004, `shade jumps at ${d}`);
    assert.ok(Math.abs(b.labelOpacity - a.labelOpacity) <= 0.0201, `label jumps at ${d}`);
    if (Math.abs(d) > 0.6) assert.ok(Math.abs(b.opacity - a.opacity) <= 0.0101, `opacity jumps at ${d}`);
  }
});

test('the turn never runs backwards, and a card is nearly upright while it is in front', () => {
  for (let d = -11; d < 10.99; d += 0.01) {
    assert.ok(cardState(d + 0.01).rotate <= cardState(d).rotate + 1e-9, `turns back at ${d}`);
  }
  // Where the front card hands over to the next, the two lie within 2.5 degrees
  // of each other, so the change of card in front does not show as a jump.
  for (const x of [0.46, 0.48, 0.5, 0.52, 0.54]) {
    const gap = Math.abs(cardState(-x).rotate - cardState(1 - x).rotate);
    assert.ok(gap <= 2.5, `cards ${gap} degrees apart at the handover (${x})`);
  }
});

test('the card in front hands over to the next by fading across, not by a cut', () => {
  // Card A leaves the front toward d = -1 (or +1) as card B arrives from d = +1
  // (or -1). Whichever is nearer covers the other; how much of A shows is its
  // opacity while it is on top, and what B leaves uncovered once B is.
  const shareOfA = (x, direction) => {
    const a = cardState(-direction * x);
    const b = cardState(direction * (1 - x));
    return a.depth > b.depth ? a.opacity : 1 - b.opacity;
  };
  for (const direction of [1, -1]) {
    let last = shareOfA(0, direction);
    assert.equal(last, 1);
    for (let x = 0.002; x <= 1; x += 0.002) {
      const share = shareOfA(x, direction);
      assert.ok(share <= last + 1e-9, `A comes back at ${x}`);
      assert.ok(last - share <= 0.01, `A is cut by ${last - share} at ${x}`);
      last = share;
    }
    assert.equal(last, 0);
  }
  // Only the card on top is ever see-through: the one under it is solid.
  for (let x = 0; x <= 1; x += 0.002) {
    const a = cardState(-x);
    const b = cardState(1 - x);
    const under = a.depth > b.depth ? b : a;
    assert.equal(under.opacity, 1, `the card underneath is see-through at ${x}`);
  }
  // And a card at rest is solid.
  for (let k = -5; k <= 5; k++) assert.equal(cardState(k).opacity, 1);
});

/* ---------- shortestTarget ---------- */

test('shortestTarget goes the short way round', () => {
  assert.equal(shortestTarget(0, 3, 22), 3);
  assert.equal(shortestTarget(0, 20, 22), -2);
  assert.equal(shortestTarget(21, 1, 22), 23);
  assert.equal(shortestTarget(5, 5, 22), 5);
  // From mid-flight the answer is still a whole number, the nearest one that is that colour.
  assert.equal(shortestTarget(20.6, 0, 22), 22);
  assert.equal(shortestTarget(-0.4, 21, 22), -1);
  assert.equal(shortestTarget(47.2, 3, 22), 47);
  for (let position = -30; position < 30; position += 0.61) {
    for (let index = 0; index < 22; index++) {
      const target = shortestTarget(position, index, 22);
      assert.equal(target, Math.round(target));
      assert.equal((((target - index) % 22) + 22) % 22, 0);
      assert.ok(Math.abs(target - position) <= 11);
    }
  }
});

/* ---------- springStep ---------- */

function run(from, target, hz, limitMs, onStep) {
  const dt = 1000 / hz;
  let state = { x: from, v: 0 };
  let t = 0;
  while (t < limitMs) {
    state = springStep(state, target, dt);
    t += dt;
    if (onStep) onStep(state, t);
    if (state.atRest) break;
  }
  return { state, t };
}

test('a five-step move comes to rest on the target within 900 ms', () => {
  const { state, t } = run(0, 5, 60, 2000);
  assert.equal(state.atRest, true);
  assert.equal(state.x, 5);
  assert.equal(state.v, 0);
  assert.ok(t <= 900, `took ${t} ms`);
});

test('one step settles in about 550 to 700 ms', () => {
  const { state, t } = run(0, 1, 60, 2000);
  assert.equal(state.atRest, true);
  assert.ok(t >= 550 && t <= 700, `took ${t} ms`);
});

test('the spring never overshoots by more than 2% of the distance', () => {
  for (const [from, target] of [
    [0, 5],
    [0, 1],
    [3, -2],
    [0, 11],
  ]) {
    const distance = Math.abs(target - from);
    const direction = Math.sign(target - from);
    run(from, target, 60, 2000, (state) => {
      const past = (state.x - target) * direction;
      assert.ok(past <= 0.02 * distance, `overshot by ${past} going ${from} to ${target}`);
    });
  }
});

test('the spring is frame-rate independent', () => {
  // Same simulated time, different step sizes: 60 Hz, 120 Hz and a janky mix.
  const at = (steps) => {
    let state = { x: 0, v: 0 };
    for (const dt of steps) state = springStep(state, 5, dt);
    return state;
  };
  const slow = at(Array(12).fill(1000 / 60)); // 200 ms
  const fast = at(Array(24).fill(1000 / 120));
  const janky = at([50, 8, 8, 34, 16, 16, 68]);
  near(fast.x, slow.x, 0.005 * 5);
  near(janky.x, slow.x, 0.005 * 5);
  near(fast.v, slow.v, 0.005 * Math.abs(slow.v));
  assert.equal(slow.atRest, false);
});

test('retargeting keeps the velocity', () => {
  let state = { x: 0, v: 0 };
  for (let i = 0; i < 6; i++) state = springStep(state, 5, 1000 / 60);
  assert.ok(state.v > 0);
  // A tiny step toward a new target barely changes the speed: nothing restarts.
  const next = springStep(state, 8, 0.01);
  near(next.v, state.v, 0.01 * state.v);
  near(next.x, state.x, 0.001);
  assert.equal(next.atRest, false);
});

test('a spring already on its target is at rest and stays there', () => {
  const state = springStep({ x: 4, v: 0 }, 4, 16);
  assert.equal(state.atRest, true);
  assert.equal(state.x, 4);
});

/* ---------- openProgress ---------- */

test('the opening runs from closed to open without overshoot', () => {
  assert.equal(openProgress(-50), 0);
  assert.equal(openProgress(0), 0);
  let last = 0;
  for (let t = 0; t <= 1200; t += 8) {
    const value = openProgress(t);
    assert.ok(value >= last && value <= 1, `not monotonic at ${t}`);
    last = value;
  }
  assert.equal(openProgress(900), 1);
});

/* ---------- hoverIntent ---------- */

test('hover fires after 90 ms of rest on a card', () => {
  const intent = hoverIntent();
  assert.equal(intent.enter('a', 100, 100, 0), null);
  assert.equal(intent.move('a', 101, 100, 40), null);
  assert.equal(intent.move('a', 102, 101, 89), null);
  assert.equal(intent.move('a', 102, 101, 90), 'a');
});

test('hover does not fire while the pointer keeps moving more than 6 px', () => {
  const intent = hoverIntent();
  intent.enter('a', 0, 0, 0);
  let x = 0;
  for (let t = 30; t <= 600; t += 30) {
    x += 7;
    assert.equal(intent.move('a', x, 0, t), null, `fired at ${t}`);
  }
  // It comes to rest: 90 ms later it fires.
  assert.equal(intent.move('a', x, 0, 689), null);
  assert.equal(intent.move('a', x, 0, 690), 'a');
});

test('moving to another card starts the wait again', () => {
  const intent = hoverIntent();
  intent.enter('a', 0, 0, 0);
  assert.equal(intent.move('b', 2, 0, 80), null);
  assert.equal(intent.move('b', 2, 0, 120), null);
  assert.equal(intent.move('b', 2, 0, 170), 'b');
});

test('nothing fires off a card, or after leaving', () => {
  const intent = hoverIntent();
  intent.enter(null, 0, 0, 0);
  assert.equal(intent.move(null, 0, 0, 500), null);
  intent.move('a', 20, 0, 600);
  intent.leave();
  assert.equal(intent.move(null, 20, 0, 900), null);
});

test('after a change hover is ignored until the pointer has moved 8 px', () => {
  const intent = hoverIntent();
  intent.enter('a', 100, 100, 0);
  assert.equal(intent.move('a', 100, 100, 90), 'a');
  intent.changed(100, 100);
  // The deck turns under a still pointer: new cards arrive, nothing fires.
  for (let t = 100; t <= 3000; t += 50) {
    assert.equal(intent.move('card' + t, 100, 100, t), null, `ran away at ${t}`);
  }
  // 7 px is still not enough, however long it rests there.
  assert.equal(intent.move('b', 107, 100, 3100), null);
  assert.equal(intent.move('b', 107, 100, 3400), null);
  // 8 px re-arms it; the wait starts from there.
  assert.equal(intent.move('b', 108, 100, 3500), null);
  assert.equal(intent.move('b', 108, 100, 3589), null);
  assert.equal(intent.move('b', 108, 100, 3590), 'b');
});

test('a change from elsewhere (an arrow, a click) also holds hover off', () => {
  const intent = hoverIntent();
  intent.enter('a', 50, 50, 0);
  intent.changed(50, 50);
  assert.equal(intent.move('a', 52, 51, 500), null);
  assert.equal(intent.move('a', 52, 51, 900), null);
});

test('the same rest does not fire twice', () => {
  const intent = hoverIntent();
  intent.enter('a', 0, 0, 0);
  assert.equal(intent.move('a', 0, 0, 90), 'a');
  assert.equal(intent.move('a', 0, 0, 200), null);
  assert.equal(intent.move('a', 0, 0, 400), null);
});
