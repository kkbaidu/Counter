import * as fc from 'fast-check';
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { settle, type Payment } from './index.ts';

const pay = (method: Payment['method'], amount_pesewas: number): Payment => ({ method, amount_pesewas });

describe('change due', () => {
  test('cash over the total gives change', () =>
    assert.deepEqual(settle(1250, [pay('cash', 2000)]), { paid_pesewas: 2000, change_pesewas: 750, owing_pesewas: 0 }));
  test('split payment: change comes out of the cash', () =>
    assert.equal(settle(5000, [pay('momo', 3000), pay('cash', 2500)]).change_pesewas, 500));
  test('short payment shows what is still owed', () =>
    assert.deepEqual(settle(5000, [pay('cash', 2000)]), { paid_pesewas: 2000, change_pesewas: 0, owing_pesewas: 3000 }));
  test('money that is not cash cannot be overpaid', () => {
    assert.throws(() => settle(100, [pay('momo', 101)]), /more than the total/);
    assert.throws(() => settle(100, [pay('card', 60), pay('credit', 60)]), /more than the total/);
  });
  test('fractions and negatives are refused', () => {
    assert.throws(() => settle(100, [pay('cash', 0.5)]));
    assert.throws(() => settle(100, [pay('cash', -1)]));
    assert.throws(() => settle(-1, []));
  });

  test('property: paid = total - owing + change, and change never exceeds cash', () => {
    const amount = fc.integer({ min: 0, max: 1e9 });
    const payment = fc.record({ method: fc.constantFrom<Payment['method']>('cash', 'momo', 'card', 'credit'), amount_pesewas: amount });
    fc.assert(fc.property(amount, fc.array(payment, { maxLength: 6 }), (total, payments) => {
      const of = (cash: boolean) => payments.filter(p => (p.method === 'cash') === cash).reduce((a, p) => a + p.amount_pesewas, 0);
      if (of(false) > total) return assert.throws(() => settle(total, payments));
      const r = settle(total, payments);
      assert.equal(r.paid_pesewas, of(true) + of(false));
      assert.equal(r.paid_pesewas, total - r.owing_pesewas + r.change_pesewas);
      assert.ok(r.change_pesewas >= 0 && r.owing_pesewas >= 0 && r.change_pesewas <= of(true));
      assert.ok(r.change_pesewas === 0 || r.owing_pesewas === 0);
    }));
  });
});
