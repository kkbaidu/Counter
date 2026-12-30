import { describe, expect, test } from 'vitest';
import { creditCheck, debtState, splitRefund } from './credit.ts';

const e = (at: string, amount_pesewas: number) => ({ at: `${at}T10:00:00.000Z`, amount_pesewas });

describe('what a customer owes', () => {
  test('payments settle the oldest debt first, and the due date follows it', () => {
    const entries = [e('2026-11-01', 3000), e('2026-12-01', 2000), e('2026-12-05', -3000)];
    expect(debtState(entries, 30, '2026-12-30')).toEqual({ owes_pesewas: 2000, due_on: '2026-12-31', days_late: 0 });
    expect(debtState(entries, 14, '2026-12-30')).toEqual({ owes_pesewas: 2000, due_on: '2026-12-15', days_late: 15 });
  });
  test('a part payment leaves the old date standing', () => {
    expect(debtState([e('2026-11-01', 3000), e('2026-12-20', -2999)], 30, '2026-12-30'))
      .toEqual({ owes_pesewas: 1, due_on: '2026-12-01', days_late: 29 });
  });
  test('nothing owed has no date, and paying ahead is kept', () => {
    expect(debtState([e('2026-11-01', 100), e('2026-11-02', -100)], 30, '2026-12-30')).toEqual({ owes_pesewas: 0, due_on: null, days_late: 0 });
    expect(debtState([e('2026-11-02', -50)], 30, '2026-12-30')).toEqual({ owes_pesewas: -50, due_on: null, days_late: 0 });
    expect(debtState([], 30, '2026-12-30').owes_pesewas).toBe(0);
  });
});

describe('selling on credit', () => {
  test('a manager is needed over the limit or when something is late', () => {
    expect(creditCheck({ owes_pesewas: 4000, days_late: 0 }, 5000, 1000)).toEqual({ over_pesewas: 0, needs_manager: false });
    expect(creditCheck({ owes_pesewas: 4000, days_late: 0 }, 5000, 1001)).toEqual({ over_pesewas: 1, needs_manager: true });
    expect(creditCheck({ owes_pesewas: 0, days_late: 1 }, 5000, 100)).toEqual({ over_pesewas: 0, needs_manager: true });
    expect(creditCheck({ owes_pesewas: 0, days_late: 0 }, 0, 100).needs_manager).toBe(true);
  });
});

describe('giving back goods bought on credit', () => {
  test('the debt comes down before any cash is handed over', () => {
    expect(splitRefund(1500, 1000, 5000)).toEqual({ credit_pesewas: 1000, cash_pesewas: 500 });
    expect(splitRefund(1500, 4000, 5000)).toEqual({ credit_pesewas: 1500, cash_pesewas: 0 });
    // already paid off: the money goes back
    expect(splitRefund(1500, 4000, 0)).toEqual({ credit_pesewas: 0, cash_pesewas: 1500 });
    expect(splitRefund(1500, 0, 800)).toEqual({ credit_pesewas: 0, cash_pesewas: 1500 });
    expect(splitRefund(1500, 4000, -20)).toEqual({ credit_pesewas: 0, cash_pesewas: 1500 });
  });
});
