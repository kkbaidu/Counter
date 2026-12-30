// Money is a whole number of pesewas. Products that can pass 2^53 are done in BigInt.
export function whole(n: number, what: string): number {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(n > Number.MAX_SAFE_INTEGER ? `${what} is too large` : `${what} must be a whole number, zero or more`);
  }
  return n;
}

export const sum = (xs: number[]) => xs.reduce((a, b) => whole(a + b, 'sum'), 0);

/** n / d rounded half up. Neither may be negative. */
export const roundDiv = (n: bigint, d: bigint) => (2n * n + d) / (2n * d);

/** A share in basis points (1500 = 15%), rounded half up. */
export const percentOf = (amount: number, bps: number) =>
  Number(roundDiv(BigInt(whole(amount, 'amount')) * BigInt(whole(bps, 'rate')), 10000n));

/**
 * Splits `total` in proportion to `weights` by largest remainder, so the parts add up exactly.
 * On equal remainders the earlier part gets the spare pesewa, so till and server agree.
 */
export function apportion(total: number, weights: number[]): number[] {
  const t = BigInt(whole(total, 'total'));
  const w = weights.map(x => BigInt(whole(x, 'weight')));
  const all = w.reduce((a, b) => a + b, 0n);
  if (all === 0n) {
    if (t !== 0n) throw new RangeError('nothing to share the money over');
    return w.map(() => 0);
  }
  const parts = w.map(x => (t * x) / all);
  let spare = Number(t - parts.reduce((a, b) => a + b, 0n));
  const byRemainder = w.map((x, i) => ({ i, rest: (t * x) % all }))
    .sort((a, b) => (a.rest === b.rest ? a.i - b.i : a.rest > b.rest ? -1 : 1));
  for (const { i } of byRemainder) {
    if (spare-- <= 0) break;
    parts[i]! += 1n;
  }
  return parts.map(Number);
}

/** What a cashier typed, such as "20" or "20.5", as pesewas. Null when it is not an amount. No floating point. */
export function toPesewas(text: string): number | null {
  const m = /^(\d{1,12})(?:\.(\d{0,2}))?$/.exec(text.trim()) ?? /^()\.(\d{1,2})$/.exec(text.trim());
  return m ? Number(m[1] || 0) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}
