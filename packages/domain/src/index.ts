// Sale rules shared by the till and the server. No I/O. Money is integer pesewas.
export const receiptNo = (tillCode: string, n: number) => `${tillCode}-${String(n).padStart(6, '0')}`;

export * from './import.ts';
export * from './money.ts';
export * from './payment.ts';
export * from './price.ts';
export * from './record.ts';
export * from './returns.ts';
export * from './staff.ts';
export * from './stock.ts';
export { GHANA_RATES, ratesOn, TAX_CLASSES, type TaxAmount, type TaxClass, type TaxCode, type TaxRate } from './tax.ts';
export * from './credit.ts';
export * from './momo.ts';
