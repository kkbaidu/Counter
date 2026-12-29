// The figures a sale is stored with. The till writes them and the server rebuilds them with this
// same code, so there is one definition of "adds up".
import { sum } from './money.ts';
import { priceSale, type SaleInput } from './price.ts';
import type { TaxAmount, TaxClass, TaxCode, TaxRate } from './tax.ts';

export type SaleRecord = {
  total_pesewas: number; base_pesewas: number; discount_pesewas: number;
  nhil_pesewas: number; getfund_pesewas: number; vat_pesewas: number;
  vat_registered: boolean; prices_include_tax: boolean;
};
export type LineRecord = {
  line_no: number; tax_class: TaxClass; qty: number; unit_price_pesewas: number;
  line_discount_pesewas: number; sale_discount_pesewas: number; base_pesewas: number;
  nhil_pesewas: number; getfund_pesewas: number; vat_pesewas: number; line_total_pesewas: number;
};

export function recordSale(input: SaleInput): { sale: SaleRecord; lines: LineRecord[] } {
  const priced = priceSale(input);
  const of = (taxes: Pick<TaxAmount, 'code' | 'amount_pesewas'>[], code: TaxCode) =>
    taxes.find(t => t.code === code)?.amount_pesewas ?? 0;
  const amounts = (taxes: Pick<TaxAmount, 'code' | 'amount_pesewas'>[]) =>
    ({ nhil_pesewas: of(taxes, 'NHIL'), getfund_pesewas: of(taxes, 'GETFUND'), vat_pesewas: of(taxes, 'VAT') });
  return {
    sale: {
      total_pesewas: priced.total_pesewas, base_pesewas: priced.base_pesewas, discount_pesewas: priced.discount_pesewas,
      ...amounts(priced.taxes),
      vat_registered: input.vat_registered, prices_include_tax: input.prices_include_tax ?? true,
    },
    lines: priced.lines.map((l, i) => ({
      line_no: i + 1, tax_class: input.lines[i]!.tax_class, qty: input.lines[i]!.qty,
      unit_price_pesewas: input.lines[i]!.unit_price_pesewas,
      line_discount_pesewas: l.line_discount_pesewas, sale_discount_pesewas: l.sale_discount_pesewas,
      base_pesewas: l.base_pesewas, ...amounts(l.taxes), line_total_pesewas: l.total_pesewas,
    })),
  };
}

/** Returns why the stored figures are wrong, or null when they add up. */
export function saleProblem(sale: SaleRecord, lines: LineRecord[], date: string, rates: readonly TaxRate[]): string | null {
  const ordered = [...lines].sort((a, b) => a.line_no - b.line_no);
  if (ordered.some((l, i) => l.line_no !== i + 1)) return 'line numbers must run 1, 2, 3';
  let expected: ReturnType<typeof recordSale>;
  try {
    expected = recordSale({
      date, rates, vat_registered: sale.vat_registered, prices_include_tax: sale.prices_include_tax,
      lines: ordered.map(l => ({ qty: l.qty, unit_price_pesewas: l.unit_price_pesewas, tax_class: l.tax_class, discount: { amount_pesewas: l.line_discount_pesewas } })),
      discount: { amount_pesewas: sum(ordered.map(l => l.sale_discount_pesewas)) },
    });
  } catch (e) {
    if (e instanceof RangeError) return e.message;
    throw e;
  }
  const differs = (got: object, want: object) =>
    Object.keys(want).find(k => (got as any)[k] !== (want as any)[k]);
  for (const [i, line] of ordered.entries()) {
    const k = differs(line, expected.lines[i]!);
    if (k) return `line ${i + 1}: ${k} does not add up`;
  }
  const k = differs(sale, expected.sale);
  return k ? `sale ${k} does not add up` : null;
}
