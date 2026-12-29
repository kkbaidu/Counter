import * as fc from 'fast-check';
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { GHANA_RATES, priceSale, ratesOn, type PriceLine, type SaleInput, type TaxClass } from './index.ts';

const item = (unit_price_pesewas: number, tax_class: TaxClass = 'standard', qty = 1): PriceLine =>
  ({ qty, unit_price_pesewas, tax_class });
const sale = (lines: PriceLine[], more: Partial<SaleInput> = {}): SaleInput =>
  ({ lines, date: '2026-12-29', vat_registered: true, ...more });
const amounts = (taxes: { code: string; amount_pesewas: number }[]) =>
  Object.fromEntries(taxes.map(t => [t.code, t.amount_pesewas]));
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

describe('inclusive prices (the default)', () => {
  test('the plan example: GH₵120.00', () => {
    const r = priceSale(sale([item(12000)]));
    assert.equal(r.total_pesewas, 12000);
    assert.equal(r.base_pesewas, 10000);
    assert.deepEqual(amounts(r.taxes), { NHIL: 250, GETFUND: 250, VAT: 1500 });
  });
  test('tax is worked out on the invoice, not line by line', () => {
    // line by line, VAT on 3 pesewas (0.375) would round to nothing ten times over
    const r = priceSale(sale(Array.from({ length: 10 }, () => item(3))));
    assert.deepEqual(amounts(r.taxes), { NHIL: 1, GETFUND: 1, VAT: 4 });
    assert.equal(r.base_pesewas, 24);
    assert.equal(sum(r.lines.map(l => amounts(l.taxes).VAT ?? 0)), 4);
  });
  test('many tiny lines never get a negative base', () => {
    const r = priceSale(sale(Array.from({ length: 100 }, () => item(1))));
    assert.ok(r.lines.every(l => l.base_pesewas >= 0));
  });
});

describe('exclusive prices', () => {
  test('tax goes on top', () => {
    const r = priceSale(sale([item(10000)], { prices_include_tax: false }));
    assert.equal(r.base_pesewas, 10000);
    assert.equal(r.total_pesewas, 12000);
    assert.deepEqual(amounts(r.taxes), { NHIL: 250, GETFUND: 250, VAT: 1500 });
  });
  test('each levy rounds half up on its own', () => {
    const r = priceSale(sale([item(20)], { prices_include_tax: false }));
    assert.deepEqual(amounts(r.taxes), { NHIL: 1, GETFUND: 1, VAT: 3 }); // 0.5, 0.5, 3.0
  });
});

describe('tax classes', () => {
  test('exempt carries no tax, zero-rated shows nil tax, standard is separate', () => {
    const r = priceSale(sale([item(12000), item(500, 'exempt'), item(700, 'zero')]));
    assert.equal(r.total_pesewas, 13200);
    assert.equal(r.base_pesewas, 11200);
    const by = Object.fromEntries(r.classes.map(c => [c.tax_class, c]));
    assert.deepEqual(by.exempt!.taxes, []);
    assert.deepEqual(amounts(by.zero!.taxes), { NHIL: 0, GETFUND: 0, VAT: 0 });
    assert.equal(by.zero!.base_pesewas, 700);
    assert.equal(by.standard!.total_pesewas, 12000);
    assert.deepEqual(amounts(r.taxes), { NHIL: 250, GETFUND: 250, VAT: 1500 });
  });
});

describe('not VAT registered', () => {
  for (const prices_include_tax of [true, false]) {
    test(`no tax lines, price is what is paid (inclusive setting ${prices_include_tax})`, () => {
      const r = priceSale(sale([item(12000), item(500, 'exempt')], { vat_registered: false, prices_include_tax }));
      assert.equal(r.total_pesewas, 12500);
      assert.deepEqual(r.taxes, []);
      assert.deepEqual(r.classes, []);
      assert.ok(r.lines.every(l => !l.taxes.length));
    });
  }
  test('needs no rates at all', () =>
    assert.equal(priceSale(sale([item(100)], { vat_registered: false, rates: [], date: '2020-01-01' })).total_pesewas, 100));
});

describe('rates with a start date', () => {
  const rates = [...GHANA_RATES, { tax_class: 'standard', code: 'VAT', bps: 1750, from: '2028-01-01' } as const];
  const vat = (date: string) => amounts(priceSale(sale([item(10000)], { date, rates, prices_include_tax: false })).taxes).VAT;
  test('the old rate applies up to the day before', () => assert.equal(vat('2027-12-31'), 1500));
  test('the new rate applies from its start date', () => assert.equal(vat('2028-01-01'), 1750));
  test('a date with no standard rate is refused, not sold tax free', () =>
    assert.throws(() => priceSale(sale([item(100)], { date: '2025-12-31' })), /no tax rate/));
  test('a badly formed date is refused', () => assert.throws(() => ratesOn(GHANA_RATES, '1/2/2027'), /date/));
  test('order of the rows does not matter', () =>
    assert.deepEqual(ratesOn([...rates].reverse(), '2028-06-01').map(r => r.bps).sort(), ratesOn(rates, '2028-06-01').map(r => r.bps).sort()));
});

describe('discounts', () => {
  test('line amount and percentage, then a whole-sale discount shared by largest remainder', () => {
    const r = priceSale(sale(
      [{ ...item(1000), discount: { amount_pesewas: 100 } }, { ...item(1000), discount: { percent_bps: 1000 } }, item(1000)],
      { discount: { amount_pesewas: 100 }, vat_registered: false }));
    assert.deepEqual(r.lines.map(l => l.line_discount_pesewas), [100, 100, 0]);
    assert.deepEqual(r.lines.map(l => l.sale_discount_pesewas), [32, 32, 36]);
    assert.equal(r.discount_pesewas, 300);
    assert.equal(r.total_pesewas, 2700);
  });
  test('tax is on the discounted price', () => {
    const r = priceSale(sale([item(24000)], { discount: { percent_bps: 5000 } }));
    assert.deepEqual(amounts(r.taxes), { NHIL: 250, GETFUND: 250, VAT: 1500 });
  });
  test('a discount cannot exceed what it discounts, or be negative or fractional', () => {
    for (const discount of [{ amount_pesewas: 101 }, { amount_pesewas: -1 }, { amount_pesewas: 0.5 }, { percent_bps: 10001 }]) {
      assert.throws(() => priceSale(sale([item(100)], { discount })));
      assert.throws(() => priceSale(sale([{ ...item(100), discount }])));
    }
  });
});

describe('bad input', () => {
  test('is refused', () => {
    assert.throws(() => priceSale(sale([])), /no lines/);
    assert.throws(() => priceSale(sale([item(1.5)])), /price/);
    assert.throws(() => priceSale(sale([item(100, 'standard', 0)])), /quantity/);
    assert.throws(() => priceSale(sale([item(100, 'standard', 1.5)])), /quantity/);
    assert.throws(() => priceSale(sale([item(100, 'luxury' as TaxClass)])), /tax class/);
    assert.throws(() => priceSale(sale([item(Number.MAX_SAFE_INTEGER, 'standard', 2)])), /too large/);
  });
});

describe('properties', () => {
  // small prices find rounding edges, large ones find overflow
  const price = fc.oneof(fc.integer({ min: 0, max: 20 }), fc.integer({ min: 0, max: 5_000_000 }), fc.integer({ min: 0, max: 1e9 }));
  const share = fc.integer({ min: 0, max: 10000 });
  const line = fc.record({
    qty: fc.oneof(fc.constant(1), fc.integer({ min: 1, max: 1000 })), price, discount: share, percent: fc.boolean(),
    tax_class: fc.constantFrom<TaxClass>('standard', 'exempt', 'zero'),
  });
  const input = fc.record({
    lines: fc.array(line, { minLength: 1, maxLength: 80 }), discount: share, percent: fc.boolean(),
    vat_registered: fc.boolean(), prices_include_tax: fc.boolean(),
  }).map(x => {
    // a fixed amount is drawn as a share of what it discounts, so it is always allowed
    const lines: PriceLine[] = x.lines.map(l => ({
      qty: l.qty, unit_price_pesewas: l.price, tax_class: l.tax_class,
      discount: l.percent ? { percent_bps: l.discount } : { amount_pesewas: Number((BigInt(l.qty * l.price) * BigInt(l.discount)) / 10000n) },
    }));
    const net = sum(lines.map(l => priceSale({ ...sale([l]), vat_registered: false }).total_pesewas));
    return sale(lines, {
      vat_registered: x.vat_registered, prices_include_tax: x.prices_include_tax,
      discount: x.percent ? { percent_bps: x.discount } : { amount_pesewas: Number((BigInt(net) * BigInt(x.discount)) / 10000n) },
    });
  });

  // where rounding has the most room to go wrong, and random baskets rarely reach
  test('equal tiny lines: every line keeps a base of zero or more', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 300 }), (price, length) => {
      const r = priceSale(sale(Array.from({ length }, () => item(price))));
      assert.ok(r.lines.every(l => l.base_pesewas >= 0));
      assert.equal(r.base_pesewas + sum(r.taxes.map(t => t.amount_pesewas)), price * length);
    }), { numRuns: 500 });
  });

  test('totals, discounts and taxes add up to the pesewa', () => {
    fc.assert(fc.property(input, s => {
      const r = priceSale(s);
      const inclusive = s.prices_include_tax !== false;
      const taxTotal = sum(r.taxes.map(t => t.amount_pesewas));

      assert.equal(r.gross_pesewas, sum(s.lines.map(l => l.qty * l.unit_price_pesewas)));
      assert.equal(r.discount_pesewas, sum(r.lines.map(l => l.line_discount_pesewas + l.sale_discount_pesewas)));
      assert.equal(r.base_pesewas + taxTotal, r.total_pesewas);
      assert.equal(r.total_pesewas, sum(r.lines.map(l => l.total_pesewas)));
      const net = r.gross_pesewas - r.discount_pesewas;
      assert.equal(r.total_pesewas, inclusive || !s.vat_registered ? net : net + taxTotal);

      for (const l of r.lines) {
        assert.equal(l.base_pesewas + sum(l.taxes.map(t => t.amount_pesewas)), l.total_pesewas);
        const values = [l.base_pesewas, l.total_pesewas, l.sale_discount_pesewas, ...l.taxes.map(t => t.amount_pesewas)];
        assert.ok(values.every(v => Number.isSafeInteger(v) && v >= 0));
      }
      if (!s.vat_registered) return assert.deepEqual([r.taxes, r.classes], [[], []]);

      assert.equal(sum(r.classes.map(c => c.total_pesewas)), r.total_pesewas);
      assert.equal(sum(r.classes.map(c => c.base_pesewas)), r.base_pesewas);
      for (const t of r.taxes)
        assert.equal(sum(r.classes.flatMap(c => c.taxes).filter(x => x.code === t.code).map(x => x.amount_pesewas)), t.amount_pesewas);

      for (const c of r.classes) {
        const mine = r.lines.filter((_, i) => s.lines[i]!.tax_class === c.tax_class);
        assert.equal(sum(mine.map(l => l.base_pesewas)), c.base_pesewas);
        assert.equal(sum(mine.map(l => l.total_pesewas)), c.total_pesewas);
        const amount = BigInt(sum(mine.map((l) => inclusive ? l.total_pesewas : l.base_pesewas)));
        const allBps = BigInt(sum(c.taxes.map(t => t.bps)));
        for (const t of c.taxes) {
          assert.equal(sum(mine.flatMap(l => l.taxes).filter(x => x.code === t.code).map(x => x.amount_pesewas)), t.amount_pesewas);
          // the invoice figure is the exact figure, rounded half up
          const d = inclusive ? 10000n + allBps : 10000n;
          assert.equal(BigInt(t.amount_pesewas), (2n * amount * BigInt(t.bps) + d) / (2n * d));
        }
      }
    }), { numRuns: 500 });
  });
});
