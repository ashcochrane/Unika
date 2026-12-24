import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs). Without
// customElements the element itself is not defined; only the pure functions
// are exported.
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/swatch-fan.js', import.meta.url), 'utf8'), sandbox);
const {
  wrapOffset,
  cardState,
  shortestTarget,
  springStep,
  openProgress,
  throwTo,
  splitShadows,
  hoverIntent,
  clickOutcome,
  refusalNote,
  mostVisible,
} = sandbox.module.exports;

function loadShared() {
  const shared = { module: { exports: {} } };
  vm.runInNewContext(readFileSync(new URL('../../assets/unika-colour.js', import.meta.url), 'utf8'), shared);
  return shared.module.exports;
}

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
  // Two labels are never readable at once: a label is gone before its card
  // stops being the one on top, on either side.
  for (let x = 0; x <= 1; x += 0.01) {
    const a = cardState(-x);
    const b = cardState(1 - x);
    assert.ok(a.labelOpacity === 0 || b.labelOpacity === 0, `two labels at ${x}`);
    if (!a.top) assert.equal(a.labelOpacity, 0);
    if (!b.top) assert.equal(b.labelOpacity, 0);
  }
  assert.ok(cardState(0.1).labelOpacity > 0 && cardState(0.1).labelOpacity < 1);
});

test('depth falls with distance on each side, and a left card is above the right card as far out', () => {
  for (let k = 0; k < 10; k++) {
    assert.ok(cardState(k).depth > cardState(k + 1).depth);
    assert.ok(cardState(-k).depth > cardState(-k - 1).depth);
  }
  for (let k = 1; k <= 10; k++) assert.ok(cardState(-k).depth > cardState(k).depth);
  // At rest no two cards share a depth, so nothing is left to paint order.
  const depths = [];
  for (let k = -11; k < 11; k++) depths.push(cardState(k).depth);
  depths.sort((a, b) => a - b);
  for (let k = 1; k < depths.length; k++) assert.ok(depths[k] - depths[k - 1] > 0.03, `depths ${depths[k]} too close`);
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
  // it moves over a whole one.
  for (let d = -n / 2; d < n / 2 - 0.01; d += 0.01) {
    const a = cardState(d);
    const b = cardState(d + 0.01);
    assert.ok(Math.abs(b.rotate - a.rotate) <= 0.22, `rotate jumps at ${d}`);
    assert.ok(Math.abs(b.depth - a.depth) <= 0.0155, `depth jumps at ${d}`);
    assert.ok(Math.abs(b.shade - a.shade) <= 0.0004, `shade jumps at ${d}`);
    assert.ok(Math.abs(b.labelOpacity - a.labelOpacity) <= 0.043, `label jumps at ${d}`);
    assert.ok(Math.abs(b.opacity - a.opacity) <= 0.0101, `opacity jumps at ${d}`);
  }
});

test('the deck turns as one: 11 degrees a position all the way through the front', () => {
  for (let d = -5; d <= 5; d += 0.05) near(cardState(d).rotate, d === 0 ? 0 : -11 * d, 1e-9);
  // A drag is followed from its first pixel: the front card is not held upright.
  near(cardState(-0.1).rotate, 1.1, 1e-9);
  near(cardState(0.4).rotate, -4.4, 1e-9);
});

/* The visible cards of an n-card deck at `position`, nearest first, as the
   element stacks them: by depth, the top card one position nearer. */
function stack(position, n) {
  const cards = [];
  for (let i = 0; i < n; i++) {
    const d = wrapOffset(i, position, n);
    const state = cardState(d);
    if (state.opacity > 0) cards.push({ i, z: state.depth + (state.top ? 1 : 0) });
  }
  return cards.sort((a, b) => b.z - a.z).map((card) => card.i);
}

test('at rest depth falls with distance, and the left card wins only a tie', () => {
  // Front to back: 0, -1, 1, -2, 2 ... A left card never lies over a right
  // card nearer the front, so no corner of one pokes out beside the front card.
  const n = 22;
  const offsets = stack(0, n).map((i) => (i > n / 2 ? i - n : i));
  assert.deepEqual(offsets, [0, -1, 1, -2, 2, -3, 3, -4, 4, -5, 5]);
  for (let k = 1; k <= 5; k++) {
    assert.ok(cardState(-k).depth > cardState(k).depth, `left ${k} is not over right ${k}`);
    assert.ok(cardState(k).depth > cardState(-k - 1).depth, `right ${k} is not over left ${k + 1}`);
  }
});

test('nothing changes places in the last 200 ms of a settle', () => {
  const n = 22;
  for (const [from, to] of [
    [1, 0],
    [0, 1],
    [5, 0],
    [0, 5],
    [0.4, 0],
    [21, 22],
  ]) {
    let state = { x: from, v: 0, atRest: false };
    const frames = [];
    for (let frame = 0; frame < 240 && !state.atRest; frame++) {
      state = springStep(state, to, 1000 / 60);
      frames.push(stack(((state.x % n) + n) % n, n).join(' '));
    }
    assert.ok(frames.length > 12, `${from} to ${to} settled in ${frames.length} frames`);
    // A card fading out past the last position may still be in an earlier
    // frame; the order of the cards that stay is what must hold.
    const last = frames[frames.length - 1];
    const stays = new Set(last.split(' '));
    for (let back = 1; back <= 12; back++) {
      const then = frames[frames.length - 1 - back].split(' ').filter((card) => stays.has(card));
      assert.equal(then.join(' '), last, `${from} to ${to}: order changed ${back} frames from rest`);
    }
  }
});

test('exactly one card is on top, and lifted clear of the rest', () => {
  const n = 22;
  for (let position = 0; position < n; position += 0.013) {
    let tops = 0;
    let topDepth = 0;
    let nextDepth = -Infinity;
    for (let i = 0; i < n; i++) {
      const state = cardState(wrapOffset(i, position, n));
      if (state.top) {
        tops++;
        topDepth = state.depth;
      } else {
        nextDepth = Math.max(nextDepth, state.depth);
      }
    }
    assert.equal(tops, 1, `${tops} cards on top at ${position}`);
    // The element draws the top card one whole position nearer, so the order
    // in front never rests on two depths being a hair apart: at the closest,
    // just before the swap, it is still half a position (4 px of Z) clear.
    assert.ok(topDepth + 1 - nextDepth >= 0.5, `top card only ${topDepth + 1 - nextDepth} clear at ${position}`);
  }
  assert.equal(cardState(0).top, true);
  assert.equal(cardState(1).top, false);
  assert.equal(cardState(-1).top, false);
});

test('no card in the fan is ever see-through', () => {
  for (let d = -5; d <= 5; d += 0.002) assert.equal(cardState(d).opacity, 1, `see-through at ${d}`);
});

test('the next card comes on top by fading in over the last, not by a cut', () => {
  // Card A leaves the front to the left as card B arrives from the right (or
  // the same frames backwards). A stays on top while a copy of B, the ghost,
  // fades in above it; once the ghost is solid, B itself takes the top and the
  // ghost is dropped. How much of B shows over A is the ghost's opacity, then 1.
  const shareOfB = (x) => {
    const b = cardState(1 - x);
    return b.top ? 1 : b.ghost;
  };
  let last = shareOfB(0);
  assert.equal(last, 0);
  for (let x = 0.002; x <= 1.0001; x += 0.002) {
    const share = shareOfB(x);
    assert.ok(share >= last - 1e-9, `B fades back at ${x}`);
    assert.ok(share - last <= 0.01, `B is cut in by ${share - last} at ${x}`);
    last = share;
  }
  assert.equal(last, 1);
  // Half way through, it is half and half.
  near(shareOfB(0.51), 0.5, 0.01);
  // Only an arriving card on the right has a ghost, and never once it is on top.
  for (let d = -11; d < 11; d += 0.01) {
    const state = cardState(d);
    assert.ok(state.ghost >= 0 && state.ghost <= 1);
    if (d <= 0 || d >= 1 || state.top) assert.equal(state.ghost, 0, `ghost at ${d}`);
  }
  // A ghost is as faint as its card where the card itself is fading out of the fan.
  near(cardState(0.5, { visible: 0 }).ghost, cardState(0.5).ghost * 0.5, 1e-9);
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

/* ---------- splitShadows ---------- */

test('a card shadow splits into what is drawn inside the card and what it casts', () => {
  const both = JSON.parse(
    JSON.stringify(splitShadows('rgba(26, 28, 34, 0.08) 0px 0px 0px 1px inset, rgba(0, 0, 0, 0.4) 0px 12px 24px -8px')),
  );
  assert.deepEqual(both, {
    inset: 'rgba(26, 28, 34, 0.08) 0px 0px 0px 1px inset',
    drop: 'rgba(0, 0, 0, 0.4) 0px 12px 24px -8px',
  });
  assert.equal(splitShadows('none').inset, 'none');
  assert.equal(splitShadows('none').drop, 'none');
  assert.equal(splitShadows('').drop, 'none');
  assert.equal(splitShadows('rgb(0, 0, 0) 0px 1px 2px 0px, rgba(0, 0, 0, 0.2) 0px 4px 8px 0px').inset, 'none');
});

/* ---------- throwTo ---------- */

test('a released drag settles on the nearest colour, or where the throw would reach', () => {
  assert.equal(throwTo(2.4, 0).target, 2);
  assert.equal(throwTo(2.6, 0).target, 3);
  assert.equal(throwTo(2.4, 0).velocity, 0);
  // A flick carries on: 10 positions a second reaches about one more.
  assert.equal(throwTo(2.0, 10).target, 3);
  assert.equal(throwTo(2.0, -10).target, 1);
  // However hard, no more than three.
  assert.equal(throwTo(2.0, 200).target, 5);
  assert.equal(throwTo(2.0, -200).target, -1);
});

test('a hard flick does not run past its colour', () => {
  // 4,500 px a second at 56 px a position is 80 positions a second.
  for (const speed of [5, 12, 30, 45, 80, 150, -5, -30, -80, -150]) {
    for (const start of [2, 2.2, 2.49, 2.51, 2.8]) {
      const thrown = throwTo(start, speed);
      const direction = Math.sign(thrown.target - start);
      let state = { x: start, v: thrown.velocity };
      for (let t = 0; t < 2000 && !state.atRest; t += 1000 / 120) {
        state = springStep(state, thrown.target, 1000 / 120);
        const past = (state.x - thrown.target) * direction;
        if (direction !== 0 && Math.sign(speed) === direction) {
          assert.ok(past <= 0.02, `overshot by ${past} from ${start} at ${speed} a second`);
        }
      }
      assert.equal(state.atRest, true);
      // The speed handed over is never more than the finger's, nor reversed.
      assert.ok(Math.abs(thrown.velocity) <= Math.abs(speed));
      assert.ok(thrown.velocity * speed >= 0);
    }
  }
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

test('after hover brings a card forward, the pointer is held until it moves 8 px', () => {
  const intent = hoverIntent();
  assert.equal(intent.held(100, 100), false);
  intent.enter('a', 100, 100, 0);
  assert.equal(intent.move('a', 100, 100, 90), 'a');
  intent.changed(100, 100, true);
  // A click here is on whatever card has slid under the pointer: it confirms.
  assert.equal(intent.held(100, 100), true);
  assert.equal(intent.held(105, 104), true);
  assert.equal(intent.move('b', 104, 100, 400), null);
  assert.equal(intent.held(104, 100), true);
  // 8 px away the hold is over, and stays over if the pointer comes back.
  assert.equal(intent.held(108, 100), false);
  assert.equal(intent.move('b', 108, 100, 500), null);
  assert.equal(intent.held(108, 100), false);
  assert.equal(intent.move('b', 101, 100, 520), null);
  assert.equal(intent.held(101, 100), false);
});

test('a change by click or arrow is not held: the next click acts', () => {
  const intent = hoverIntent();
  intent.enter('a', 50, 50, 0);
  intent.changed(50, 50);
  assert.equal(intent.held(50, 50), false);
  // Hover is still off until the pointer moves, as before.
  assert.equal(intent.move('a', 50, 50, 500), null);
  // A hover hold is ended by a later click or arrow change.
  intent.changed(50, 50, true);
  assert.equal(intent.held(50, 50), true);
  intent.changed(50, 50);
  assert.equal(intent.held(50, 50), false);
});

test('another card under a resting pointer is pointed at: the rest starts again on it', () => {
  // The pointer stops on a; the page lays itself out again and b is under the
  // same spot. The check after the rest finds b. (The deck's own turns, a
  // scroll and the opening are held off by changed(), below.)
  const intent = hoverIntent();
  intent.enter('a', 100, 100, 0);
  assert.equal(intent.move('b', 100, 100, 90), null);
  assert.equal(intent.waiting(), true);
  assert.equal(intent.move('b', 100, 100, 179), null);
  assert.equal(intent.move('b', 100, 100, 180), 'b');
  // The same from no card at all (the edge of the front card, a gap).
  const edge = hoverIntent();
  edge.enter(null, 100, 100, 0);
  assert.equal(edge.waiting(), false);
  assert.equal(edge.move('a', 100, 100, 50), null);
  assert.equal(edge.move('a', 100, 100, 140), 'a');
  // And a rest timed from a timer, same place, same card, fires as ever.
  const again = hoverIntent();
  again.enter('a', 10, 10, 0);
  assert.equal(again.move('a', 10, 10, 90), 'a');
});

test('a still pointer is held only by changed(): the opening, arriving over the fan, a colour change, a scroll', () => {
  const intent = hoverIntent();
  intent.changed(100, 100);
  assert.equal(intent.move('a', 100, 100, 50), null);
  assert.equal(intent.move('b', 100, 100, 400), null);
  assert.equal(intent.waiting(), false);
  // It takes real travel to point again: 8 px, then the usual rest.
  assert.equal(intent.move('b', 103, 100, 1000), null);
  assert.equal(intent.move('b', 103, 100, 1400), null);
  assert.equal(intent.move('b', 109, 100, 1500), null);
  assert.equal(intent.move('b', 109, 100, 1590), 'b');
});

test('while the card hover chose is still arriving, a click is not yet a click on the front card', () => {
  const intent = hoverIntent();
  intent.enter('a', 100, 100, 0);
  assert.equal(intent.move('a', 100, 100, 90), 'a');
  intent.changed(100, 100, true, 90);
  // The card pointed at slides under the pointer and becomes the front card,
  // a link. A click in the same breath chose it; it does not follow the link.
  assert.equal(intent.settling(100, 100, 300), true);
  assert.equal(intent.settling(102, 101, 880), true);
  // Once it has had time to arrive, a click on it is a click on the link.
  assert.equal(intent.settling(100, 100, 890), false);
  // So is one after the pointer has moved, or after a change that was not hover's.
  assert.equal(intent.settling(108, 100, 300), false);
  intent.changed(100, 100, false, 1000);
  assert.equal(intent.settling(100, 100, 1100), false);
});

/* ---------- clickOutcome ---------- */

const click = (over) =>
  JSON.parse(
    JSON.stringify(clickOutcome(Object.assign({ byKey: false, front: 3, held: false, settling: false }, over))),
  );

test('a click on the front card follows its link; on any other card it brings that card forward', () => {
  assert.deepEqual(click({ pressed: null, under: null }), { follow: true, goTo: null });
  assert.deepEqual(click({ pressed: 5, under: 5 }), { follow: false, goTo: 5 });
  // The card is the one the button went down on, wherever the deck has turned to since.
  assert.deepEqual(click({ pressed: 5, under: 6 }), { follow: false, goTo: 5 });
  assert.deepEqual(click({ pressed: 5, under: null }), { follow: false, goTo: 5 });
  // Pressed on the front card, let go over another: neither a link nor a choice.
  assert.deepEqual(click({ pressed: null, under: 6 }), { follow: false, goTo: null });
  // The card pressed has become the front card since: it is chosen, not opened.
  assert.deepEqual(click({ pressed: 3, under: 4 }), { follow: false, goTo: null });
});

test('a click while hover holds the card it chose confirms that card and does nothing else', () => {
  assert.deepEqual(click({ pressed: 6, under: 6, held: true, settling: true }), { follow: false, goTo: null });
  // The chosen card has slid under the pointer already: not yet a click on its link.
  assert.deepEqual(click({ pressed: null, under: null, held: true, settling: true }), { follow: false, goTo: null });
  // Once it has had time to arrive, a click on it opens it.
  assert.deepEqual(click({ pressed: null, under: null, held: true, settling: false }), { follow: true, goTo: null });
});

test('Enter on the focused front card always follows its link', () => {
  // A keyboard click has no press and reports no pointer; hover's hold is not about it.
  assert.deepEqual(click({ byKey: true, under: null, held: true, settling: true }), { follow: true, goTo: null });
  assert.deepEqual(click({ byKey: true, under: 3, settling: true }), { follow: true, goTo: null });
  // A press left over from the mouse does not redirect it.
  assert.deepEqual(click({ byKey: true, pressed: 5, under: null }), { follow: true, goTo: null });
});

/* ---------- The element, without a page ---------- */

// The class as the browser would define it, with its frames and timers held
// until the test runs them. Only what a method touches is filled in.
function fanClass() {
  let Fan = null;
  const frames = new Map();
  const timers = new Map();
  let id = 0;
  const hold = (queue) => (handler) => {
    id += 1;
    queue.set(id, handler);
    return id;
  };
  const run =
    (queue) =>
    (...args) => {
      const due = Array.from(queue.values());
      queue.clear();
      due.forEach((handler) => handler(...args));
    };
  const box = {
    module: { exports: {} },
    HTMLElement: class {},
    customElements: { get: () => undefined, define: (name, element) => (Fan = element) },
    requestAnimationFrame: hold(frames),
    cancelAnimationFrame: (key) => frames.delete(key),
    performance: { now: () => 1000 },
    document: { hidden: false, elementFromPoint: () => 'a card' },
    window: { setTimeout: hold(timers), clearTimeout: (key) => timers.delete(key) },
  };
  vm.runInNewContext(readFileSync(new URL('../../assets/swatch-fan.js', import.meta.url), 'utf8'), box);
  return { Fan, frames, timers, runFrames: run(frames), runTimers: run(timers), document: box.document };
}

test('the loop asks for frames only while the deck moves, and none once it is at rest', () => {
  const { Fan, frames, runFrames } = fanClass();
  const fan = Object.create(Fan.prototype);
  let drawn = 0;
  let arrived = 0;
  Object.assign(fan, {
    frame: 0,
    last: null,
    onScreen: true,
    opening: false,
    drag: null,
    resting: false,
    position: 0,
    velocity: 0,
    target: 1,
    render: () => (drawn += 1),
    arrive() {
      arrived += 1;
      this.resting = true;
    },
  });
  fan.tick = fan.tick.bind(fan);
  fan.kick();
  fan.kick();
  assert.equal(frames.size, 1, 'two kicks are one loop');
  let now = 0;
  while (frames.size && drawn < 200) runFrames((now += 1000 / 60));
  assert.equal(arrived, 1);
  assert.ok(drawn > 20 && drawn < 60, `${drawn} frames for one step`);
  assert.equal(frames.size, 0, 'at rest nothing is scheduled');
});

test('the loop does not run off screen or in a hidden tab', () => {
  const { Fan, frames, document } = fanClass();
  const fan = Object.assign(Object.create(Fan.prototype), { frame: 0, onScreen: false });
  fan.kick();
  fan.onScreen = true;
  document.hidden = true;
  fan.kick();
  assert.equal(frames.size, 0);
});

function hoveringFan(tools) {
  const chosen = [];
  const fan = Object.assign(Object.create(tools.Fan.prototype), {
    hoverTimer: 0,
    hoverFrame: 0,
    pointer: { x: 10, y: 10 },
    onScreen: true,
    drag: null,
    cards: [],
    stage: { contains: () => true },
    keyAt: () => 4,
    goTo: (index) => chosen.push(index),
  });
  fan.checkHover = fan.checkHover.bind(fan);
  // A pointer that has rested on card 4 since time 0; the clock says 1000.
  fan.intent = hoverIntent();
  fan.intent.move(4, 10, 10, 0);
  fan.hoverTimer = tools.timers.size;
  return { fan, chosen };
}

test('a rest is decided one frame after its timer, not in it', () => {
  const tools = fanClass();
  const { fan, chosen } = hoveringFan(tools);
  fan.checkHover();
  assert.deepEqual(chosen, []);
  tools.runFrames(1000);
  assert.deepEqual(chosen, [4]);
});

test('anything the pointer did during a stall comes before the decision and calls it off', () => {
  const mouse = { pointerType: 'mouse', clientX: 60, clientY: 10, timeStamp: 1000, target: null, buttons: 0 };
  const causes = {
    move: (fan) => fan.onPointerMove(mouse),
    leave: (fan) => fan.onPointerLeave(mouse),
    press: (fan) => fan.onPointerDown(mouse),
    scroll: (fan) => fan.onScroll(),
    enter: (fan) => fan.onPointerEnter(mouse),
    // An arrow press; choose() is what every other change goes through too.
    change: (fan) => {
      Object.assign(fan, { cards: [0, 1, 2, 3, 4], target: 0, motion: { matches: true } });
      Object.assign(fan, { select() {}, arrive() {} });
      fan.step(1);
    },
  };
  Object.keys(causes).forEach((cause) => {
    const tools = fanClass();
    const { fan, chosen } = hoveringFan(tools);
    fan.checkHover();
    causes[cause](fan);
    tools.runFrames(1000);
    assert.deepEqual(chosen, [], cause);
  });
});

test('a refusal for a colour no longer in front says which colour and why', () => {
  const card = { name: 'Soft White', code: 'CF081' };
  const note = (kind, message) => refusalNote(card, { kind, message });
  assert.equal(note('soldout', 'x'), 'Soft White CF081: sold out');
  assert.equal(note('maxed', 'x'), 'Soft White CF081: no more in stock');
  assert.equal(note('refused', 'Not in your market.'), 'Soft White CF081: Not in your market.');
  // The cart may have it all the same: the shared sentence, not "not added".
  const { addFailure } = loadShared();
  const lost = addFailure(0, null);
  assert.equal(
    refusalNote(card, lost),
    'Soft White CF081: The cart did not answer. Check your cart before trying again.',
  );
});

test('how many cards a deck may show each side: a small one shows every card', () => {
  assert.equal(mostVisible(1), 0);
  assert.equal(mostVisible(2), 1);
  assert.equal(mostVisible(3), 1);
  // From four up a card must be hidden before it crosses behind.
  assert.equal(mostVisible(4), 1);
  assert.equal(mostVisible(5), 1);
  assert.equal(mostVisible(6), 2);
  assert.equal(mostVisible(22), 10);
});

test('in a deck of two or three every card is in view, whichever is in front', () => {
  [2, 3].forEach((n) => {
    for (let front = 0; front < n; front++) {
      for (let i = 0; i < n; i++) {
        const state = cardState(wrapOffset(i, front, n), { visible: mostVisible(n) });
        assert.equal(state.opacity, 1, `card ${i} of ${n}, ${front} in front`);
        assert.equal(state.ghost, 0);
      }
    }
  });
});

test('a small deck changes at once, with no frame in which a card is half way', () => {
  const { Fan, frames } = fanClass();
  const make = (count) => {
    const seen = [];
    const fan = Object.assign(Object.create(Fan.prototype), {
      cards: Array.from({ length: count }, () => ({})),
      index: 0,
      target: 0,
      position: 0,
      onScreen: true,
      frame: 0,
      hoverTimer: 0,
      hoverFrame: 0,
      pointer: { x: 0, y: 0 },
      motion: { matches: false },
      intent: hoverIntent(),
      select(index) {
        this.index = index;
      },
      arrive: () => seen.push('arrive'),
    });
    fan.tick = () => {};
    fan.step(1);
    return seen;
  };
  assert.deepEqual(make(3), ['arrive']);
  assert.equal(frames.size, 0);
  assert.deepEqual(make(4), []);
  assert.equal(frames.size, 1);
});
