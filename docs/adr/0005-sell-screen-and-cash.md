# 0005: the sell screen and cash payments

## Decided

- The till is now the approved design (`pos-brief/mockups/app.html`), in React. The test harness is gone.
- Every sale carries a `payment` record with the cash handed over. Change is that amount less the total (`settle` in `packages/domain`). The server refuses a sale whose payment does not cover it, and takes only cash for now.
- Cash typed at the till is read into pesewas with no floating point (`toPesewas`).
- Products gained a category and a photo address. The till fetches each photo once into its own cache, so tiles still show offline.
- A held sale is kept in the browser, one per till.

## Not yet

Spreadsheet import and adding products, photo upload (the sample photos load from Unsplash), barcodes, selling units (carton, piece), discounts and manager approval, cashier PINs, returns, MoMo, card and credit, sending receipts, and reprinting an earlier receipt. Printing uses the system print dialog; no thermal printer has been tried.
