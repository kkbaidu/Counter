// Payments against a sale total. Only cash can be over the total, and gives change.
import { sum, whole } from './money.ts';

export type Payment = { method: 'cash' | 'momo' | 'card' | 'credit'; amount_pesewas: number };

export function settle(totalPesewas: number, payments: Payment[]) {
  const total = whole(totalPesewas, 'total');
  const amounts = (cash: boolean) => sum(payments.filter(p => (p.method === 'cash') === cash).map(p => whole(p.amount_pesewas, 'payment')));
  const other = amounts(false);
  if (other > total) throw new RangeError('payment other than cash is more than the total');
  const paid = sum([other, amounts(true)]);
  return { paid_pesewas: paid, change_pesewas: Math.max(0, paid - total), owing_pesewas: Math.max(0, total - paid) };
}
