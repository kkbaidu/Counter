import * as fc from 'fast-check';
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { GHANA_RATES, recordSale, saleProblem, type SaleInput, type TaxClass } from './index.ts';

const input: SaleInput = {
  date: '2026-12-29', vat_registered: true,
  lines: [{ qty: 2, unit_price_pesewas: 6000, tax_class: 'standard' }, { qty: 1, unit_price_pesewas: 500, tax_class: 'exempt' }],
};
const check = (r: ReturnType<typeof recordSale>) => saleProblem(r.sale, r.lines, input.date, GHANA_RATES);

describe('the figures a sale is stored with', () => {
  test('carry line numbers and each tax', () => {
    const { sale, lines } = recordSale(input);
    assert.deepEqual(sale, {
      total_pesewas: 12500, base_pesewas: 10500, discount_pesewas: 0, nhil_pesewas: 250, getfund_pesewas: 250,
      vat_pesewas: 1500, vat_registered: true, prices_include_tax: true,
    });
    assert.deepEqual(lines.map(l => l.line_no), [1, 2]);
    assert.equal(lines[1]!.vat_pesewas, 0);
  });
  test('pass the check, in whatever order the lines arrive', () => {
    const r = recordSale({ ...input, discount: { percent_bps: 750 } });
    assert.equal(check(r), null);
    assert.equal(check({ sale: r.sale, lines: [...r.lines].reverse() }), null);
  });
  test('a changed figure is named', () => {
    const r = recordSale(input);
    assert.match(check({ ...r, sale: { ...r.sale, vat_pesewas: 1499 } })!, /vat_pesewas/);
    assert.match(check({ ...r, lines: [{ ...r.lines[0]!, line_total_pesewas: 1 }, r.lines[1]!] })!, /line 1: line_total/);
  });
  test('bad lines are refused, not thrown', () => {
    const r = recordSale(input);
    assert.match(check({ ...r, lines: [] })!, /no lines/);
    assert.match(check({ ...r, lines: [r.lines[0]!, { ...r.lines[1]!, line_no: 1 }] })!, /line numbers/);
    assert.match(check({ ...r, lines: [{ ...r.lines[0]!, qty: 1.5 }, r.lines[1]!] })!, /quantity/);
  });

  test('property: what the till records always passes, and any figure off by one does not', () => {
    const line = fc.record({
      qty: fc.integer({ min: 1, max: 50 }), unit_price_pesewas: fc.integer({ min: 1, max: 1_000_000 }),
      tax_class: fc.constantFrom<TaxClass>('standard', 'exempt', 'zero'),
    });
    const sale = fc.record({
      lines: fc.array(line, { minLength: 1, maxLength: 20 }), percent_bps: fc.integer({ min: 0, max: 10000 }),
      vat_registered: fc.boolean(), prices_include_tax: fc.boolean(),
    });
    const figures = ['total_pesewas', 'base_pesewas', 'discount_pesewas', 'nhil_pesewas', 'getfund_pesewas', 'vat_pesewas'] as const;
    fc.assert(fc.property(sale, fc.constantFrom(...figures), ({ percent_bps, ...s }, figure) => {
      const r = recordSale({ ...s, date: input.date, discount: { percent_bps } });
      assert.equal(check(r), null);
      assert.ok(check({ ...r, sale: { ...r.sale, [figure]: r.sale[figure] + 1 } }));
    }));
  });
});
