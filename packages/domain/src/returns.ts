// What a return gives back. It is worked out from the line as it was sold, so discounts and the
// tax of that day come back exactly, and returning a line in pieces never gives more than returning it whole.
export type SoldLine = { qty: number; line_total_pesewas: number; base_pesewas: number; nhil_pesewas: number; getfund_pesewas: number; vat_pesewas: number };
export type Refund = { amount_pesewas: number; base_pesewas: number; nhil_pesewas: number; getfund_pesewas: number; vat_pesewas: number };

export function returnProblem(sold: number, returned: number, qty: number): string | null {
  if (!Number.isInteger(qty) || qty < 1) return 'a return needs a whole number of items';
  return returned + qty > sold ? 'more is coming back than was sold' : null;
}

/** The refund for `qty` more of this line, when `returned` of it have come back already. */
export function refundFor(line: SoldLine, returned: number, qty: number): Refund {
  const problem = returnProblem(line.qty, returned, qty);
  if (problem) throw new RangeError(problem);
  // share of the first n of the line, so the parts always add back up to the whole
  const share = (total: number) => Math.round(total * (returned + qty) / line.qty) - Math.round(total * returned / line.qty);
  const amount_pesewas = share(line.line_total_pesewas);
  const taxes = { nhil_pesewas: share(line.nhil_pesewas), getfund_pesewas: share(line.getfund_pesewas), vat_pesewas: share(line.vat_pesewas) };
  // on amounts of a few pesewas the rounded taxes can come to more than the refund
  let base = amount_pesewas - taxes.nhil_pesewas - taxes.getfund_pesewas - taxes.vat_pesewas;
  for (const k of ['vat_pesewas', 'getfund_pesewas', 'nhil_pesewas'] as const) {
    const cut = Math.min(taxes[k], Math.max(0, -base));
    taxes[k] -= cut;
    base += cut;
  }
  return { amount_pesewas, base_pesewas: base, ...taxes };
}
