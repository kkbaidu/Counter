// The debt book. No I/O. A charge is positive; a repayment, or goods given back, is negative.
import { sum } from './money.ts';

export type Entry = { at: string; amount_pesewas: number };
export type Debt = { owes_pesewas: number; due_on: string | null; days_late: number };

const DAY = 86_400_000;

/** Repayments settle the oldest charge first, so the due date is that of the oldest one still open. */
export function debtState(entries: Entry[], days: number, today: string): Debt {
  const charges = entries.filter(e => e.amount_pesewas > 0).sort((a, b) => a.at.localeCompare(b.at));
  let paid = sum(entries.filter(e => e.amount_pesewas < 0).map(e => -e.amount_pesewas));
  const owes_pesewas = sum(charges.map(c => c.amount_pesewas)) - paid;
  for (const c of charges) {
    if (paid >= c.amount_pesewas) { paid -= c.amount_pesewas; continue; }
    const due = Date.parse(c.at.slice(0, 10)) + days * DAY;
    return { owes_pesewas, due_on: new Date(due).toISOString().slice(0, 10), days_late: Math.max(0, Math.round((Date.parse(today) - due) / DAY)) };
  }
  return { owes_pesewas, due_on: null, days_late: 0 };
}

export function creditCheck(debt: Pick<Debt, 'owes_pesewas' | 'days_late'>, limitPesewas: number, amountPesewas: number) {
  const over_pesewas = Math.max(0, debt.owes_pesewas + amountPesewas - limitPesewas);
  return { over_pesewas, needs_manager: over_pesewas > 0 || debt.days_late > 0 };
}

/** `creditLeft` is what of this sale's credit has not already been given back. */
export function splitRefund(refundPesewas: number, creditLeft: number, owes: number) {
  const credit_pesewas = Math.max(0, Math.min(refundPesewas, creditLeft, owes));
  return { credit_pesewas, cash_pesewas: refundPesewas - credit_pesewas };
}
