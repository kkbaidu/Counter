import * as fc from 'fast-check';
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { apportion, percentOf, roundDiv } from './index.ts';

describe('roundDiv', () => {
  test('rounds half up', () => {
    assert.equal(roundDiv(5n, 10n), 1n);
    assert.equal(roundDiv(4n, 10n), 0n);
    assert.equal(roundDiv(15n, 10n), 2n);
    assert.equal(roundDiv(2n, 3n), 1n);
  });
});

describe('percentOf', () => {
  test('takes basis points, half up', () => {
    assert.equal(percentOf(1000, 1500), 150);
    assert.equal(percentOf(10, 500), 1); // 0.5 pesewa
    assert.equal(percentOf(0, 1500), 0);
  });
  test('refuses fractions', () => {
    assert.throws(() => percentOf(10.5, 100), /whole/);
    assert.throws(() => percentOf(100, 2.5), /whole/);
  });
});

describe('apportion', () => {
  test('gives spare pesewas to the largest remainders, earlier first on a tie', () => {
    assert.deepEqual(apportion(100, [1, 1, 1]), [34, 33, 33]);
    assert.deepEqual(apportion(10, [1, 2]), [3, 7]);
    assert.deepEqual(apportion(0, [0, 0]), [0, 0]);
  });
  test('cannot share money over nothing', () => assert.throws(() => apportion(1, [0])));

  test('property: parts add up and each is within one pesewa of its exact share', () => {
    const money = fc.integer({ min: 0, max: 1e12 });
    fc.assert(fc.property(money, fc.array(money, { minLength: 1, maxLength: 60 }), (total, weights) => {
      const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
      fc.pre(sum > 0n);
      const parts = apportion(total, weights);
      assert.equal(parts.reduce((a, b) => a + b, 0), total);
      parts.forEach((p, i) => {
        const floor = (BigInt(total) * BigInt(weights[i]!)) / sum;
        assert.ok(Number.isSafeInteger(p) && (BigInt(p) === floor || BigInt(p) === floor + 1n));
      });
    }));
  });
});
