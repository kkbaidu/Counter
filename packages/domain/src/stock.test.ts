import { describe, expect, it } from 'vitest';
import { stockStatus } from './stock.ts';

describe('how a product stands', () => {
  it('says nothing about one that was never received or counted', () => expect(stockStatus(-4, 10, false)).toBe('uncounted'));
  it('is out at nothing or below, since a till may sell past zero', () => {
    expect(stockStatus(0, 0, true)).toBe('out');
    expect(stockStatus(-2, 10, true)).toBe('out');
  });
  it('is low at the warning level and fine above it', () => {
    expect(stockStatus(10, 10, true)).toBe('low');
    expect(stockStatus(11, 10, true)).toBe('ok');
    expect(stockStatus(1, 0, true)).toBe('ok');
  });
});
