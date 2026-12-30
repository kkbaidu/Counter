import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { checkPin, expectedCash, hashPin, isPin, LOCK_MINUTES, pinTry } from './index.ts';

describe('PINs', () => {
  test('a PIN is four digits', () => {
    assert.deepEqual(['1234', '0000', '123', '12345', '12a4', ''].map(isPin), [true, true, false, false, false, false]);
  });
  test('only the right PIN matches, and two people with one PIN are stored differently', async () => {
    const [a, b] = [await hashPin('4821'), await hashPin('4821')];
    assert.notEqual(a, b);
    assert.ok(!a.includes('4821'));
    assert.deepEqual(await Promise.all([checkPin('4821', a), checkPin('4822', a), checkPin('4821', 'rubbish')]), [true, false, false]);
  });
  test('five wrong tries lock for five minutes', () => {
    let state = { wrong: 0, until: 0 };
    for (let i = 0; i < 4; i++) state = pinTry(state, false, 1000).state;
    assert.equal(state.until, 0);
    const fifth = pinTry(state, false, 1000);
    assert.equal(fifth.locked, true);
    assert.equal(fifth.state.until, 1000 + LOCK_MINUTES * 60_000);
    // even the right PIN waits, and afterwards there are five new tries
    assert.equal(pinTry(fifth.state, true, 2000).ok, false);
    assert.equal(pinTry(fifth.state, true, fifth.state.until).ok, true);
    assert.deepEqual(pinTry(fifth.state, false, fifth.state.until).state, { wrong: 1, until: 0 });
  });
  test('the right PIN clears the count', () => {
    assert.deepEqual(pinTry({ wrong: 3, until: 0 }, true, 1).state, { wrong: 0, until: 0 });
  });
});

test('the drawer should hold the opening money, the cash sales and what was put in, less what was taken out', () => {
  assert.equal(expectedCash(20000, [3000, 3800], [{ direction: 'out', amount_pesewas: 8000 }, { direction: 'in', amount_pesewas: 500 }]), 19300);
  assert.equal(expectedCash(0, [], []), 0);
});
