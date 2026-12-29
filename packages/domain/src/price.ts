// Prices a whole sale: discounts first, then tax. No I/O.
import { apportion, percentOf, sum, whole } from './money.ts';
import { classTax, GHANA_RATES, ratesOn, TAX_CLASSES, type TaxAmount, type TaxClass, type TaxCode, type TaxRate } from './tax.ts';

export type Discount = { amount_pesewas: number } | { percent_bps: number };
/** `qty` counts the smallest unit sold; `unit_price_pesewas` is the price of one. */
export type PriceLine = { qty: number; unit_price_pesewas: number; tax_class: TaxClass; discount?: Discount };
export type SaleInput = {
  lines: PriceLine[];
  /** Off the whole sale, after line discounts. */
  discount?: Discount;
  /** The day of the sale, YYYY-MM-DD. */
  date: string;
  vat_registered: boolean;
  /** Ignored when not VAT registered: the price is what the customer pays. */
  prices_include_tax?: boolean;
  rates?: readonly TaxRate[];
};

export type PricedLine = {
  gross_pesewas: number;
  line_discount_pesewas: number;
  sale_discount_pesewas: number;
  /** Value without tax. */
  base_pesewas: number;
  taxes: TaxAmount[];
  total_pesewas: number;
};
export type ClassSummary = { tax_class: TaxClass; base_pesewas: number; taxes: TaxAmount[]; total_pesewas: number };
export type PricedSale = {
  lines: PricedLine[];
  gross_pesewas: number;
  discount_pesewas: number;
  base_pesewas: number;
  /** One entry per tax, over all classes. Empty when not VAT registered. */
  taxes: { code: TaxCode; amount_pesewas: number }[];
  classes: ClassSummary[];
  total_pesewas: number;
};

function discountOn(amount: number, discount: Discount | undefined): number {
  if (!discount) return 0;
  if ('percent_bps' in discount) {
    if (discount.percent_bps > 10000) throw new RangeError('discount is more than 100%');
    return percentOf(amount, discount.percent_bps);
  }
  if (whole(discount.amount_pesewas, 'discount') > amount) throw new RangeError('discount is more than the price');
  return discount.amount_pesewas;
}

export function priceSale(sale: SaleInput): PricedSale {
  if (!sale.lines.length) throw new RangeError('sale has no lines');
  const gross = sale.lines.map(l => {
    if (!Number.isSafeInteger(l.qty) || l.qty <= 0) throw new RangeError('quantity must be a whole number above zero');
    if (!TAX_CLASSES.includes(l.tax_class)) throw new RangeError(`unknown tax class: ${l.tax_class}`);
    return whole(l.qty * whole(l.unit_price_pesewas, 'price'), 'line total');
  });
  const lineOff = sale.lines.map((l, i) => discountOn(gross[i]!, l.discount));
  const afterLine = gross.map((g, i) => g - lineOff[i]!);
  const saleOff = apportion(discountOn(sum(afterLine), sale.discount), afterLine);

  const lines: PricedLine[] = gross.map((g, i) => {
    const net = afterLine[i]! - saleOff[i]!;
    return { gross_pesewas: g, line_discount_pesewas: lineOff[i]!, sale_discount_pesewas: saleOff[i]!, base_pesewas: net, taxes: [], total_pesewas: net };
  });

  const classes: ClassSummary[] = [];
  if (sale.vat_registered) {
    const inclusive = sale.prices_include_tax ?? true;
    const rates = ratesOn(sale.rates ?? GHANA_RATES, sale.date);
    for (const taxClass of TAX_CLASSES) {
      const mine = lines.filter((_, i) => sale.lines[i]!.tax_class === taxClass);
      if (!mine.length) continue;
      const { taxes, lines: shares } = classTax(taxClass, mine.map(l => l.total_pesewas), rates, inclusive, sale.date);
      mine.forEach((line, i) => {
        line.taxes = shares[i]!;
        const tax = sum(line.taxes.map(t => t.amount_pesewas));
        if (inclusive) line.base_pesewas -= tax;
        else line.total_pesewas = whole(line.total_pesewas + tax, 'line total');
      });
      classes.push({ tax_class: taxClass, base_pesewas: sum(mine.map(l => l.base_pesewas)), taxes, total_pesewas: sum(mine.map(l => l.total_pesewas)) });
    }
  }

  const byCode = new Map<TaxCode, number>();
  for (const t of classes.flatMap(c => c.taxes)) byCode.set(t.code, (byCode.get(t.code) ?? 0) + t.amount_pesewas);

  return {
    lines,
    gross_pesewas: sum(gross),
    discount_pesewas: sum([...lineOff, ...saleOff]),
    base_pesewas: sum(lines.map(l => l.base_pesewas)),
    taxes: [...byCode].map(([code, amount_pesewas]) => ({ code, amount_pesewas })),
    classes,
    total_pesewas: sum(lines.map(l => l.total_pesewas)),
  };
}
