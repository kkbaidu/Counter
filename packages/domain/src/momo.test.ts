import { expect, test } from 'vitest';
import { momoNumber, networkOf } from './momo.ts';

test('a Ghana mobile number, however it was typed', () => {
  for (const typed of ['024 000 0001', '0240000001', '+233 24 000 0001', '233240000001', '24 000 0001']) expect(momoNumber(typed)).toBe('0240000001');
  for (const typed of ['', '024 000 000', '02400000011', '0300000001', 'abc', '+44 7700 900000']) expect(momoNumber(typed)).toBeNull();
});
test('the network is guessed from the first digits, and only guessed', () => {
  expect(networkOf('0240000001')).toBe('mtn');
  expect(networkOf('0200000001')).toBe('vod');
  expect(networkOf('0270000001')).toBe('atl');
  expect(networkOf('0230000001')).toBeNull();
});
