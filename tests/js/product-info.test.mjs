import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Theme script, run as a classic script (see unika-colour.test.mjs). Without
// customElements the element itself is not defined; only the helper is exported.
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/product-info.js', import.meta.url), 'utf8'), sandbox);
const { unikaOfferedReplacement } = sandbox.module.exports;

const values = (list) => list.map(([value, offered]) => ({ value, offered }));

test('Tube / Outer of 9 then Boxed kit picks Outer of 10', () => {
  const options = [
    {
      selected: 'Boxed kit 25g',
      values: values([
        ['Tube 25g', true],
        ['Boxed kit 25g', true],
      ]),
    },
    {
      selected: 'Outer of 9',
      values: values([
        ['Single', true],
        ['Outer of 9', false],
        ['Outer of 10', true],
      ]),
    },
  ];
  assert.deepEqual({ ...unikaOfferedReplacement(options) }, { index: 1, value: 'Outer of 10' });
});

test('Single stays Single when the new format offers it', () => {
  const options = [
    {
      selected: 'Boxed kit 25g',
      values: values([
        ['Tube 25g', true],
        ['Boxed kit 25g', true],
      ]),
    },
    {
      selected: 'Single',
      values: values([
        ['Single', true],
        ['Outer of 9', false],
        ['Outer of 10', true],
      ]),
    },
  ];
  assert.equal(unikaOfferedReplacement(options), null);
});

test('a product with one Format is left alone', () => {
  const options = [
    { selected: 'Tube 25g', values: values([['Tube 25g', true]]) },
    {
      selected: 'Outer of 9',
      values: values([
        ['Single', true],
        ['Outer of 9', true],
      ]),
    },
  ];
  assert.equal(unikaOfferedReplacement(options), null);
});

test('a selection that exists is left alone', () => {
  const options = [
    {
      selected: 'Tube 25g',
      values: values([
        ['Tube 25g', true],
        ['Boxed kit 25g', true],
      ]),
    },
    {
      selected: 'Outer of 9',
      values: values([
        ['Single', true],
        ['Outer of 9', true],
        ['Outer of 10', false],
      ]),
    },
  ];
  assert.equal(unikaOfferedReplacement(options), null);
});

test('nothing offered returns null', () => {
  const options = [
    {
      selected: 'Boxed kit 25g',
      values: values([
        ['Tube 25g', true],
        ['Boxed kit 25g', true],
      ]),
    },
    {
      selected: 'Outer of 9',
      values: values([
        ['Single', false],
        ['Outer of 9', false],
        ['Outer of 10', false],
      ]),
    },
  ];
  assert.equal(unikaOfferedReplacement(options), null);
});

test('with no value of the same kind, the first offered value is chosen', () => {
  const options = [
    {
      selected: 'Outer of 9',
      values: values([
        ['Outer of 9', false],
        ['Single', true],
        ['Pair', true],
      ]),
    },
  ];
  assert.deepEqual({ ...unikaOfferedReplacement(options) }, { index: 0, value: 'Single' });
});
