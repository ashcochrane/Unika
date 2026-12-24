import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Run as a classic script, as the other tests do: package.json is "type": "module".
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/unika-colour.js', import.meta.url), 'utf8'), sandbox);
const { hexToLab, colourFamily } = sandbox.module.exports;
const section = readFileSync(new URL('../../sections/home-matcher.liquid', import.meta.url), 'utf8');

/* The order the home fan is dealt in. Liquid lays the ring out in
   sections/home-matcher.liquid, so that the fan is the same before and after
   the script; this is the same sum, and the last test holds the two together. */
const brightness = (hex) => {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return (r * 299 + g * 587 + b * 114) / 1000;
};
const divisor = (a, b) => (b ? divisor(b, a % b) : a);
function fanRing(colours) {
  const ranked = [...colours].sort((a, b) => brightness(b.hex) - brightness(a.hex) || (a.code < b.code ? -1 : 1));
  let step = Math.max(1, Math.floor((ranked.length * 2) / 5));
  while (divisor(ranked.length, step) !== 1) step++;
  return ranked.map((_, position) => ranked[(position * step) % ranked.length]);
}

// The ColorFill colours in stock on 24 December 2026.
const inStock = Object.entries({
  CF026: '#C1AA8F',
  CF027: '#DADDD7',
  CF031: '#C8BDA8',
  CF044: '#DCDBD3',
  CF047: '#A3A29E',
  CF048: '#E5E3DA',
  CF050: '#C1C1BA',
  CF070: '#F6F7F4',
  CF081: '#F2EEE6',
  CF119: '#D3CEBF',
  CF124: '#E5E9E2',
  CF140: '#B09B85',
  CF153: '#837E79',
  CF155: '#5E5D5D',
  CF256: '#6D6A67',
  CF390: '#6C6D6E',
  CF391: '#525252',
  CF402: '#3D3D3D',
  CF409: '#B18E6C',
  CF411: '#63514A',
  CF412: '#B3B1AC',
  CF416: '#987C6A',
}).map(([code, hex]) => ({ code, hex }));

function nearest(ring, code) {
  const front = ring.findIndex((colour) => colour.code === code);
  return [-4, -3, -2, -1, 1, 2, 3, 4].map((by) => ring[(front + by + ring.length) % ring.length]);
}
const apart = (a, b) => Math.hypot(...hexToLab(a.hex).map((value, axis) => value - hexToLab(b.hex)[axis]));

test('every colour in stock is in the ring once, whatever the count', () => {
  for (let count = 1; count <= inStock.length; count++) {
    const ring = fanRing(inStock.slice(0, count));
    assert.equal(ring.length, count);
    assert.equal(new Set(ring).size, count);
  }
});

test('the ring does not depend on the order the colours come in', () => {
  assert.deepEqual(fanRing([...inStock].reverse()), fanRing(inStock));
});

test('the eight cards round Soft White are a mixed deck', () => {
  const families = nearest(fanRing(inStock), 'CF081').map((colour) => colourFamily(colour.hex));
  for (const family of ['dark', 'oak', 'grey', 'white']) assert.ok(families.includes(family), family);
});

test('no two neighbours look alike', () => {
  const ring = fanRing(inStock);
  ring.forEach((colour, position) => {
    const next = ring[(position + 1) % ring.length];
    assert.ok(apart(colour, next) >= 12, `${colour.code} beside ${next.code}: ${apart(colour, next).toFixed(1)}`);
  });
});

test('the section deals the same ring', () => {
  for (const line of [
    'assign fan_ranked = fan_records | strip | split: "|#|" | sort',
    'assign first_step = fan_size | times: 2 | divided_by: 5 | at_least: 1',
    'assign rank = forloop.index0 | times: fan_step | modulo: fan_size',
  ]) {
    assert.ok(section.replaceAll("'", '"').includes(line), line);
  }
});
