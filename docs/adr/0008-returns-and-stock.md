# 0008: Returns and stock

Date: 2026-12-30. Status: accepted (screens approved from the mock-up).

## Returns

- **A sale is never edited.** A return is a new record that points to it, numbered per till (`MAD-1-R000001`).
- **The refund comes from the line as it was sold**, so discounts and that day's tax come back exactly.
  Returning a line in parts never gives more than returning it whole (`refundFor`).
- **Every return needs a manager's PIN** and is paid in cash from the drawer of an open shift.
- **Damaged goods do not go back into stock.** They left it when they were sold.
- **The server refuses** more coming back than was sold, or figures that do not match the sale. It **keeps and
  flags** a return without a manager's approval, because the money has already gone.
- **Offline, a till returns only its own sales**: another till may already have taken the goods back.

## Stock

- **Stock is the sum of movements**, in single pieces. Nothing overwrites a level.
- **A count is blind and moves nothing** until the owner accepts it. The difference is measured against the
  movements up to the moment of counting, so sales made afterwards are not counted twice.
- **Negative stock is allowed.** A till never refuses to sell something the customer is holding.
- **Cost is entered and read only by the owner.** It is not sent to tills. Nothing uses it yet.

## Open

- **Tax on returns is not settled.** For a VAT-registered shop, GRA's E-VAT guidance speaks of cancelling the
  original invoice and issuing a new one (plan, section 4). The return slip here is not a tax document.
  Confirm with an accountant before a registered shop relies on it.
- Every till receives the whole history of stock movements. Send it a level per product before that gets large.
- No suppliers list, purchase orders, batch numbers or expiry warnings. An expiry date is only recorded.
- The camera does not scan barcodes; a scanner that types does.
