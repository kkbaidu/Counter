# 0010: Hardening (phase 5)

Date: 30 December 2026. Status: done on a development computer, not yet on shop hardware.

## Results

| Check | Target | Result |
|---|---|---|
| Kill the browser, cut the network, lose replies: cash, split, credit, repayment, return | nothing lost or doubled | passed |
| Seven days offline, closing and killing the browser daily | all arrive, with their own dates | passed (21 sales, clock moved by the test) |
| 10,000 products, processor slowed four times: open offline | under 2 s | 0.4 s |
| Same: search | under 150 ms | under 25 ms |
| Same: scan to line | under 100 ms | under 60 ms |
| Backup, wipe, restore | same data, rules and permissions | passed, and all tests passed on the restored copy |
| Contrast and control names, every screen, light and dark | WCAG AA | no findings |
| Card and MoMo sale by keyboard alone | works | passed |

## What failed, and was fixed

- **10,000 products froze the till.** It drew every product as a tile, so the first download did not finish in ten minutes. The grid now draws 60 and says to search or scan for the rest.
- **One MoMo payment could confirm four sales** that arrived at the same moment. Claims on one payment now take turns.
- **The server read requests of any size.** The limit is now 4 MB.
- **A till could send endless MoMo prompts to one phone.** The limit is now five in ten minutes.

## Backups

`pnpm backup` and `pnpm backup:restore <file> --yes` (`scripts/backup.mjs`). A backup is only usable with the same `.env`. **Anything sold after a backup is lost from the server by restoring it**, and tills do not send it again. Before a real shop, hosting needs point-in-time recovery and a copy kept off the server.

## Accepted for now, to settle before a real shop

- A cashier can mark a cash sale or repayment as card. Compare the card total with the card machine each day.
- A till holds the staff PIN hashes. Four digits can be guessed by someone who takes the device and copies its storage. Turn a lost till off at once and change the PINs.
- A till holds the whole shop's sales and customers' names and phone numbers, other branches included.
- A till that has been tampered with can name any manager as the approver.
- The sign-in limit is shared by everyone until a trusted proxy supplies the caller's address.
- The server is set up for one computer: fixed `localhost` addresses, no HTTPS, no security headers on the web pages.
- `pnpm audit`: the critical advisory in `pnpm` was fixed by moving to 12.31.0. A moderate one remains in `esbuild`, reached only through a database tool; it needs its development server, which is not used.

## Not checked

Real printer, cash drawer and cheap tablet; a screen reader; text over photos and gradients; the owner screens with 10,000 products; a new cashier and a new shop trying it.
