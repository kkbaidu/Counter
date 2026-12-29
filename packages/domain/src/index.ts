// Sale rules shared by the till and the server. No I/O. Money is integer pesewas.
export type Line = { qty: number; unit_price_pesewas: number; line_total_pesewas: number };

const pesewas = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

export const lineTotal = (qty: number, unitPrice: number) => qty * unitPrice;
export const saleTotal = (lines: Pick<Line, 'qty' | 'unit_price_pesewas'>[]) =>
  lines.reduce((sum, l) => sum + lineTotal(l.qty, l.unit_price_pesewas), 0);

/** Returns why the sale is wrong, or null when it adds up. */
export function saleProblem(sale: { total_pesewas: number }, lines: Line[]): string | null {
  if (!lines.length) return 'sale has no lines';
  for (const l of lines) {
    if (!Number.isSafeInteger(l.qty) || l.qty <= 0) return 'quantity must be a whole number above zero';
    if (!pesewas(l.unit_price_pesewas)) return 'price must be whole pesewas';
    if (l.line_total_pesewas !== lineTotal(l.qty, l.unit_price_pesewas)) return 'line total does not add up';
  }
  if (!pesewas(sale.total_pesewas) || sale.total_pesewas !== saleTotal(lines)) return 'sale total does not add up';
  return null;
}

export const receiptNo = (tillCode: string, n: number) => `${tillCode}-${String(n).padStart(6, '0')}`;

export * from './money.ts';
export * from './payment.ts';
export * from './price.ts';
export { GHANA_RATES, ratesOn, TAX_CLASSES, type TaxAmount, type TaxClass, type TaxCode, type TaxRate } from './tax.ts';
