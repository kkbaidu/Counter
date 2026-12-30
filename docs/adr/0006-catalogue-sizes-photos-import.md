# 0006: Catalogue: sizes, barcodes, photos and spreadsheet import

Date: 2026-12-30. Status: accepted (screens approved from the mock-up).

## Decisions

- **A product is one piece; a size is several of them.** `product` holds the single piece (price, barcode,
  what it is called). `product_size` holds other ways to sell it, such as a carton of 12, with its own price
  and barcode. A sale line records the size and how many pieces it held, and stock moves in pieces.
- **Nothing in the catalogue is deleted.** A product is taken off the tills and a removed size is hidden,
  because past sales refer to them. A hidden size gives up its barcode.
- **Photos are kept in PostgreSQL.** The browser shrinks them to at most 640 pixels. The server accepts only
  JPEG, PNG or WebP, judged by their first bytes. They are served without sign-in at an address that cannot
  be guessed, so a till can show and cache them. Move them to object storage when the database grows.
- **Import is CSV only.** Rows are matched by barcode, then by name. An empty cell changes nothing.
  The office shows the plan and the server makes it again from the same rows with the same code
  (`packages/domain/src/import.ts`), inside one transaction, so importing a file twice adds nothing.
- **A sale at an old price is kept and flagged**, for sizes as for single pieces.

## Not done yet

Stock quantities and cost price (phase 3). Excel files directly. A barcode is unique among products and
among sizes by database index; across the two it is checked in code, under a lock.
