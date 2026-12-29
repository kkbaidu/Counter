# ADR 0002: How tax is rounded

Date: 29 December 2026. Status: proposed, **to be confirmed with GRA** (during E-VAT certification at the latest,
better before a VAT-registered shop uses the till). This is an engineering choice, not tax advice.

## Decision

Code: `packages/domain/src/tax.ts` and `price.ts`.

1. All money is whole pesewas. Rates are basis points (15% = 1500). No floating point.
2. Discounts come off first: line discounts, then the whole-sale discount, shared over the lines by largest remainder.
   Tax is on what is left. A percentage discount is rounded half up.
3. Tax is worked out **once per tax class on the invoice**, not line by line.
4. NHIL, GETFund and VAT are **each** rounded **half up**, each from the exact figure:
   - inclusive prices: `tax = class total × rate / (1 + 20%)`, and the base is the total less the three rounded taxes;
   - exclusive prices: `tax = class base × rate`, and the total is the base plus the three rounded taxes.
5. The class's whole tax is shared over its lines by largest remainder, then each line's share is split between the
   three taxes the same way. On equal remainders the earlier line gets the pesewa.
6. A business that is not VAT registered gets no tax lines, and the shelf price is what the customer pays.

Example, inclusive: GH₵120.00 is base 100.00, NHIL 2.50, GETFund 2.50, VAT 15.00.

## What follows from it

- NHIL and GETFund are always equal on the invoice, as two equal rates on one base should be.
- With inclusive prices the total is exactly what the shelf says. The base takes the rounding, so it can differ from
  `total / 1.2` by up to 2 pesewas.
- On a single line, a tax can differ by a pesewa or so from its rate times that line, and NHIL can differ from GETFund.
  Invoice figures are unaffected. No line ever has a negative base.
- Line order matters. The till and the server must price the same lines **in the same order**.
  `sale_line` has no line number yet; it needs one before the server can check tax.
- A past sale is reprinted from its stored figures, never priced again. So a rate or rule change cannot alter it.

## Rejected

- **Tax line by line.** Ten 3-pesewa items would show no VAT at all, and the sum of the lines would drift from the invoice.
- **Largest remainder between base and the three taxes.** The total comes out the same, but NHIL and GETFund could
  differ by a pesewa on the invoice.
- **Sharing each tax over the lines on its own.** The same small lines collect every spare pesewa; a 1-pesewa line
  could carry 3 pesewas of tax.

## Questions for GRA or an accountant

- Is half up per levy, on the invoice, the rule? What does a certified E-VAT invoice expect per line?
- Do zero-rated supplies carry nil NHIL and GETFund as well as nil VAT? Here all three are 0%.
- The E-VAT guidelines say a discount counts for tax only if it is open to every customer on the same terms.
  Here **every** discount reduces the taxable value. Private discounts may need tax on the undiscounted price.
- Is cash change ever rounded to a larger coin? Here it is exact to the pesewa.

## Rates

Seeded from 1 January 2026. A sale dated earlier is refused when the business is VAT registered. A new rate is a new
row with its start date; a tax that is abolished gets a row at 0%.
