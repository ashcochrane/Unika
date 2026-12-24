import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// A theme script, run as a classic script (see unika-colour.test.mjs).
const sandbox = { module: { exports: {} } };
vm.runInNewContext(readFileSync(new URL('../../assets/colour-sold-out.js', import.meta.url), 'utf8'), sandbox);
const { variantMap, packNote, distanceLimit } = sandbox.module.exports;

test('the cart script gets the variant each band cell carries, by colour code', () => {
  const map = variantMap([
    { code: 'CF119', variantId: '51650355691617' },
    { code: 'CF050', variantId: '51650355691618' },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(map)), {
    CF119: { id: 51650355691617, available: true },
    CF050: { id: 51650355691618, available: true },
  });
});

test('a tube Single needs no note', () => {
  assert.equal(packNote({ format: 'Tube 25g', pack: 'Single', price: '$13.38 NZD' }), '');
});

test('any other format or pack is named with its price', () => {
  assert.equal(
    packNote({ format: 'Boxed kit 25g', pack: 'Single', price: '$17.35 NZD' }),
    'Boxed kit 25 g, Single, $17.35 NZD',
  );
  assert.equal(
    packNote({ format: 'Tube 25g', pack: 'Outer of 9', price: '$104.87 NZD' }),
    'Tube 25 g, Outer of 9, $104.87 NZD',
  );
});

test('a number is set apart from its unit, whatever the size', () => {
  assert.equal(
    packNote({ format: 'Tube 290ml', pack: 'Outer of 12', price: '$90.00 NZD' }),
    'Tube 290 ml, Outer of 12, $90.00 NZD',
  );
  assert.equal(packNote({ format: 'Kit 2.5kg', pack: 'Single', price: '$9.00 NZD' }), 'Kit 2.5 kg, Single, $9.00 NZD');
});

test('the largest distance a suggestion may have is a limit only when it is a number above 0', () => {
  assert.equal(distanceLimit('8'), 8);
  assert.equal(distanceLimit('7.5'), 7.5);
  [undefined, '', ' ', 'eight', '0', '-3'].forEach((value) => {
    assert.equal(distanceLimit(value), undefined, `"${value}" is no limit`);
  });
});
