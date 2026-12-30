import { describe, expect, it } from 'vitest';
import { refundFor, returnProblem } from './returns.ts';

const line = { qty: 3, line_total_pesewas: 4800, base_pesewas: 4001, nhil_pesewas: 100, getfund_pesewas: 100, vat_pesewas: 599 };
const add = (a: ReturnType<typeof refundFor>, k: keyof ReturnType<typeof refundFor>, b: ReturnType<typeof refundFor>) => a[k] + b[k];

describe('what a return gives back', () => {
  it('gives the price paid for each one that comes back', () => {
    expect(refundFor(line, 0, 1).amount_pesewas).toBe(1600);
  });
  it('adds up to exactly the line, however it is split', () => {
    const awkward = { qty: 3, line_total_pesewas: 1000, base_pesewas: 835, nhil_pesewas: 21, getfund_pesewas: 21, vat_pesewas: 123 };
    const parts = [refundFor(awkward, 0, 1), refundFor(awkward, 1, 1), refundFor(awkward, 2, 1)];
    for (const k of ['amount_pesewas', 'base_pesewas', 'nhil_pesewas', 'getfund_pesewas', 'vat_pesewas'] as const) {
      expect(parts.reduce((s, p) => s + p[k], 0)).toBe(k === 'amount_pesewas' ? 1000 : awkward[k]);
    }
    expect(add(parts[0]!, 'amount_pesewas', parts[1]!)).toBe(refundFor(awkward, 0, 2).amount_pesewas);
  });
  it('splits each amount into parts that add up and are never negative', () => {
    for (let total = 1; total < 60; total++) {
      const tiny = { qty: 7, line_total_pesewas: total, base_pesewas: total - 3 * Math.floor(total / 9), nhil_pesewas: Math.floor(total / 9), getfund_pesewas: Math.floor(total / 9), vat_pesewas: Math.floor(total / 9) };
      for (let before = 0; before < 7; before++) {
        const p = refundFor(tiny, before, 1);
        expect(p.base_pesewas + p.nhil_pesewas + p.getfund_pesewas + p.vat_pesewas).toBe(p.amount_pesewas);
        expect(Math.min(p.base_pesewas, p.nhil_pesewas, p.getfund_pesewas, p.vat_pesewas)).toBeGreaterThanOrEqual(0);
      }
    }
  });
  it('refuses more than is left, part of one, and nothing', () => {
    expect(returnProblem(3, 0, 3)).toBeNull();
    expect(returnProblem(3, 2, 2)).toBe('more is coming back than was sold');
    expect(returnProblem(3, 0, 0)).toBeTruthy();
    expect(returnProblem(3, 0, 1.5)).toBeTruthy();
    expect(() => refundFor(line, 3, 1)).toThrow(RangeError);
  });
});
