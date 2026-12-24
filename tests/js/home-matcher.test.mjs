import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs).
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/home-matcher.js', import.meta.url), 'utf8'), sandbox);
const { brandsFromRanges, brandLine, shouldSearch, matcherLink, panelState, restIntent, latestOnly } =
  sandbox.module.exports;

const brand = (name, count) => ({ name, count });
// Objects made inside the sandbox have another realm's prototype; copy them out.
const plain = (value) => JSON.parse(JSON.stringify(value));

/* ---------- brandsFromRanges ---------- */

test('a joint range counts for each of its brands', () => {
  const brands = plain(
    brandsFromRanges({ 'Formica and Laminex': 124, Prime: 54, Motivi: 8, 'ASD-Motivi': 4, Formica: 2 }),
  );
  assert.deepEqual(brands, [
    brand('Formica', 126),
    brand('Laminex', 124),
    brand('Prime', 54),
    brand('Motivi', 8),
    brand('ASD-Motivi', 4),
  ]);
});

test('a range nobody has described is its own brand, blanks are dropped', () => {
  assert.deepEqual(plain(brandsFromRanges({ 'Poly-Tec': 3, ' ': 2, constructor: 1 })), [
    brand('Poly-Tec', 3),
    brand('constructor', 1),
  ]);
  assert.deepEqual(plain(brandsFromRanges({})), []);
});

/* ---------- brandLine ---------- */

test('nine brands: the five with the most laminates, then the rest as a word', () => {
  const brands = [
    brand('Arborite', 8),
    brand('Egger', 10),
    brand('Formica', 126),
    brand('Duropal', 27),
    brand('Motivi', 12),
    brand('Laminex', 124),
    brand('Prime', 54),
    brand('Fenix', 9),
    brand('Wilsonart', 53),
  ];
  assert.equal(brandLine(brands), 'Formica, Laminex, Prime, Wilsonart, Duropal and four more brands');
  assert.equal(brands[0].name, 'Arborite', 'the caller’s list is left in its order');
});

test('ties go by name', () => {
  const brands = ['F', 'E', 'D', 'C', 'B', 'A'].map((name) => brand(name, 3));
  assert.equal(brandLine(brands), 'A, B, C, D, E and one more brand');
});

test('ten or more others are a figure', () => {
  const brands = Array.from({ length: 15 }, (_, i) => brand(String.fromCharCode(65 + i), 1));
  assert.equal(brandLine(brands), 'A, B, C, D, E and 10 more brands');
  assert.equal(brandLine(brands.slice(0, 14)), 'A, B, C, D, E and nine more brands');
});

test('five or fewer brands are all named', () => {
  const brands = [brand('Prime', 5), brand('Egger', 4), brand('Fenix', 3), brand('Motivi', 2), brand('Duropal', 1)];
  assert.equal(brandLine(brands), 'Prime, Egger, Fenix, Motivi and Duropal');
  assert.equal(brandLine(brands.slice(0, 2)), 'Prime and Egger');
  assert.equal(brandLine(brands.slice(0, 1)), 'Prime');
  assert.equal(brandLine([]), '');
});

/* ---------- Searching ---------- */

test('typing searches from two characters, Find match from one', () => {
  assert.equal(shouldSearch('', false), false);
  assert.equal(shouldSearch(' o ', false), false);
  assert.equal(shouldSearch('oa', false), true);
  assert.equal(shouldSearch('o', true), true);
  assert.equal(shouldSearch('  ', true), false);
});

test('the link to the full matcher carries the query', () => {
  assert.equal(matcherLink('/pages/colour-matcher', ' B&Q oak '), '/pages/colour-matcher?q=B%26Q%20oak');
  assert.equal(matcherLink('/pages/colour-matcher?view=x', 'oak'), '/pages/colour-matcher?view=x&q=oak');
  assert.equal(matcherLink('/pages/colour-matcher', ' '), '/pages/colour-matcher');
});

test('the panel: its link carries the query whatever the search found, or if there was nothing to search', () => {
  const url = '/pages/colour-matcher';
  const link = '/pages/colour-matcher?q=zzzz';
  assert.deepEqual(plain(panelState(url, 'zzzz', true, true, 0)), {
    open: true,
    none: true,
    failed: false,
    href: link,
  });
  assert.deepEqual(plain(panelState(url, 'zzzz', true, false, 0)), {
    open: true,
    none: false,
    failed: true,
    href: link,
  });
  const found = plain(panelState(url, 'zzzz', true, true, 5));
  assert.equal(found.href, link);
  assert.equal(found.none || found.failed, false);
  assert.deepEqual(plain(panelState(url, 'z', false, true, 0)), {
    open: false,
    none: false,
    failed: false,
    href: '/pages/colour-matcher?q=z',
  });
});

/* ---------- restIntent ---------- */

test('a pointer that rests on a row picks it once', () => {
  const rest = restIntent();
  assert.equal(rest.move('CF1', 10, 10, 0), null);
  assert.equal(rest.waiting(), true);
  assert.equal(rest.move('CF1', 12, 11, 60), null);
  assert.equal(rest.move('CF1', 12, 11, 90), 'CF1');
  assert.equal(rest.waiting(), false);
  assert.equal(rest.move('CF1', 12, 11, 300), null);
});

test('a pointer travelling down the list picks nothing, however slowly it crosses a row', () => {
  const rest = restIntent();
  for (let i = 0; i <= 40; i++) {
    assert.equal(rest.move(i < 20 ? 'CF1' : 'CF2', 10, i * 7, i * 50), null);
  }
});

test('leaving a row starts over, and a row with no colour to show is never picked', () => {
  const rest = restIntent();
  rest.move('CF1', 10, 10, 0);
  rest.leave();
  assert.equal(rest.waiting(), false);
  assert.equal(rest.move('CF1', 10, 10, 95), null);
  assert.equal(rest.move(null, 10, 60, 100), null);
  assert.equal(rest.move(null, 10, 60, 400), null);
  assert.equal(rest.waiting(), false);
});

test('of several questions asked while the laminates load, only the last is answered', () => {
  const answers = [];
  const latest = latestOnly();
  const first = latest((loaded) => answers.push(['first', loaded]));
  const second = latest((loaded) => answers.push(['second', loaded]));
  first(true);
  second(true);
  assert.deepEqual(answers, [['second', true]]);
  latest((loaded) => answers.push(['third', loaded]))(false);
  assert.deepEqual(answers[1], ['third', false]);
});
