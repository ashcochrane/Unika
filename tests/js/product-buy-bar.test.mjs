import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs).
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/product-buy-bar.js', import.meta.url), 'utf8'), sandbox);
const { moneyFormatter, totalText } = sandbox.module.exports;

// The sample is `123456789 | money_with_currency`, as Liquid renders it.
test('formats like money_with_currency for NZD', () => {
  const format = moneyFormatter('$1,234,567.89 NZD');
  assert.equal(format(1338), '$13.38 NZD');
  assert.equal(format(2676), '$26.76 NZD');
  assert.equal(format(104870), '$1,048.70 NZD');
  assert.equal(format(5), '$0.05 NZD');
  assert.equal(format(123456789), '$1,234,567.89 NZD');
});

test('keeps other separators, prefixes and suffixes', () => {
  assert.equal(moneyFormatter('€1.234.567,89 EUR')(104870), '€1.048,70 EUR');
  assert.equal(moneyFormatter('1 234 567,89 kr SEK')(104870), '1 048,70 kr SEK');
  assert.equal(moneyFormatter("CHF 1'234'567.89")(104870), "CHF 1'048.70");
  assert.equal(moneyFormatter('¥1,234,568 JPY')(104870), '¥1,049 JPY');
  assert.equal(moneyFormatter('$1234567.89 NZD')(104870), '$1048.70 NZD');
});

test('returns null for a sample it cannot read, so no total is shown', () => {
  assert.equal(moneyFormatter(''), null);
  assert.equal(moneyFormatter('$12.00 NZD'), null);
  assert.equal(moneyFormatter(undefined), null);
});

const nzd = moneyFormatter('$1,234,567.89 NZD');
const base = { format: nzd, cents: 1338, unitMoney: '$13.38 NZD', quantity: 2, soldOut: false, priceBreaks: false };

test('total is unit price times quantity', () => {
  assert.equal(totalText(base), ', $26.76 NZD');
});

test('no total with volume price breaks, sold out, or a unit price that does not match the page', () => {
  assert.equal(totalText({ ...base, priceBreaks: true }), '');
  assert.equal(totalText({ ...base, soldOut: true }), '');
  assert.equal(totalText({ ...base, unitMoney: '$13.38' }), '');
  assert.equal(totalText({ ...base, format: null }), '');
  assert.equal(totalText({ ...base, quantity: 0 }), '');
});
