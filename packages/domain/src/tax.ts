// Tax rates are data with a start date, so a rate change is a new row, not a release.
// Rounding rule: docs/adr/0002-tax-rounding.md (to be confirmed with GRA).
import { apportion, roundDiv, whole } from './money.ts';

export const TAX_CLASSES = ['standard', 'exempt', 'zero'] as const;
export type TaxClass = (typeof TAX_CLASSES)[number];

/** In the order a receipt shows them. */
const TAX_CODES = ['NHIL', 'GETFUND', 'VAT'] as const;
export type TaxCode = (typeof TAX_CODES)[number];

/** Exempt goods have no rates. `from` is the first day the rate applies, as YYYY-MM-DD. */
export type TaxRate = { tax_class: 'standard' | 'zero'; code: TaxCode; bps: number; from: string };
export type TaxAmount = { code: TaxCode; bps: number; amount_pesewas: number };

// The rates in force since the 2026 changes. Earlier dates are deliberately not covered.
export const GHANA_RATES: readonly TaxRate[] = TAX_CODES.flatMap(code => [
  { tax_class: 'standard', code, bps: code === 'VAT' ? 1500 : 250, from: '2026-01-01' } as const,
  { tax_class: 'zero', code, bps: 0, from: '2026-01-01' } as const,
]);

/** The rates that apply on a day. Ghana is on UTC, so the UTC date is the local date. */
export function ratesOn(rates: readonly TaxRate[], date: string): TaxRate[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError('date must be YYYY-MM-DD');
  const latest = new Map<string, TaxRate>();
  for (const r of rates) {
    const key = `${r.tax_class} ${r.code}`;
    const found = latest.get(key);
    if (r.from <= date && (!found || r.from > found.from)) latest.set(key, r);
  }
  return [...latest.values()];
}

/**
 * Tax for one class on one invoice. `amounts` are the lines' prices after discounts:
 * tax inclusive when `inclusive`, otherwise before tax. Each tax is worked out on the sum
 * of the lines, rounded half up, then shared back over the lines.
 */
export function classTax(taxClass: TaxClass, amounts: number[], rates: TaxRate[], inclusive: boolean, date: string) {
  const inForce = taxClass === 'exempt' ? [] : TAX_CODES.map(code => {
    const rate = rates.find(r => r.tax_class === taxClass && r.code === code);
    if (!rate) throw new RangeError(`no tax rate for ${code} (${taxClass}) on ${date}`);
    return { code, bps: whole(rate.bps, 'rate') };
  });
  const amount = BigInt(amounts.reduce((a, b) => whole(a + b, 'sum'), 0));
  const divisor = BigInt(10000 + (inclusive ? inForce.reduce((a, r) => a + r.bps, 0) : 0));
  const taxes: TaxAmount[] = inForce.map(r => ({ ...r, amount_pesewas: Number(roundDiv(amount * BigInt(r.bps), divisor)) }));

  // Share the class's whole tax over the lines first, then split each line's share by tax code.
  // Sharing each code on its own could give a one-pesewa line three pesewas of tax.
  let left = apportion(taxes.reduce((a, t) => a + t.amount_pesewas, 0), amounts);
  const lines: TaxAmount[][] = amounts.map(() => []);
  for (const t of taxes) {
    const parts = apportion(t.amount_pesewas, left);
    parts.forEach((p, i) => lines[i]!.push({ ...t, amount_pesewas: p }));
    left = left.map((l, i) => l - parts[i]!);
  }
  return { taxes, lines };
}
