# Counter

Retail point of sale for Ghana. Plan: [docs/01-pos-planning-and-architecture.md](docs/01-pos-planning-and-architecture.md).

So far this repository holds:

- the offline sync spike ([ADR 0001](docs/adr/0001-offline-sync-powersync.md));
- the money and tax rules in `packages/domain` ([ADR 0002](docs/adr/0002-tax-rounding.md));
- the database with row-level security, and the server's check of each sale ([ADR 0003](docs/adr/0003-database-and-sale-checks.md));
- owner sign-in with a second factor, and till enrolment ([ADR 0004](docs/adr/0004-sign-in-and-till-enrolment.md));
- the owner's screens: sign-in, authenticator setup, tills and sales to check;
- the sell screen with cash and receipts, working offline ([ADR 0005](docs/adr/0005-sell-screen-and-cash.md)).

## Run the demo

Needs Docker running, Node 24 and pnpm.

```bash
pnpm install
```
```bash
pnpm run setup
```
```bash
pnpm stack:up
```
```bash
pnpm demo
```

Open the two till links it prints (Chrome or Edge) and type the code shown beside each. A till asks only once. In the terminal: `c` cuts or restores the internet,
`l` loses the reply to the next upload, `s` shows what the server has, `q` quits.

Try this:

1. Wait for **Synced**, then press `c`. The till says **Offline**.
2. Sell a few items. Close the tab, or quit the browser. Open the link again: the app opens and the sales are still waiting.
3. Press `s`: the server has none of them yet.
4. Press `c` again. The till says **Synced**, and `s` shows each sale once.

Use `localhost:5190` as printed. That address goes through the switchable "internet".

## Owner screens

Create an owner once, with the business id of the sample shop (`00000000-0000-4000-8000-000000000001`):

```bash
pnpm owner:create
```

Then, with `pnpm demo` running, open `http://localhost:5190/office.html` (use `localhost`, not `127.0.0.1`). The first sign-in sets up your authenticator app.

## Products

In the owner screens, **Products** adds, edits and imports what the shop sells. A spreadsheet needs a heading line and at least a name and a price column, saved as CSV. A barcode scanner works in the till's search box.

## Staff and shifts

Add people under **Staff** in the owner screens, each with a job and a 4-digit PIN. With no cashier or manager added, tills sell as before. Once there is one, a till asks who is selling, and they open a shift by counting the drawer. **Drawer** records cash put in or taken out; **Close** counts the drawer at the end. A manager’s PIN allows a 5% discount, unlocks a locked PIN and closes someone else’s shift. **Shifts** and **Activity** show the owner what happened.

## Returns and stock

On a till, **Returns** finds a sale by its receipt number. A manager’s PIN is needed, the cash comes from the drawer, and each item goes back on the shelf or is marked damaged. With no internet a till can only return its own sales.

A person with the **Stock keeper** job signs in on a till to receive deliveries, count the shelves and write off stock. **Stock** in the owner screens shows what is left, each product’s history and the warning level, and takes deliveries and corrections. A count changes nothing until you accept it there. A product shows as “not counted yet” until it has had a delivery or an accepted count. Returns and the stock keeper need staff to be set up.

## Money

A till takes cash, MoMo, card or credit, or two of them for one sale. **Credit** on a till is the debt book: who owes, and taking a repayment. In the owner screens, **Today** and **Reports** show sales, how people paid, profit where costs are known and a CSV download; **Credit** sets limits and sends a reminder by WhatsApp; **MoMo** lists payments to check against your statement.

MoMo requests go through the shop's own Paystack account, under **MoMo** then **Paystack**, with a test key only for now. They have not been tried against Paystack itself yet ([ADR 0009](docs/adr/0009-money.md)). To see the flow with a stand-in on your computer and no account:

```bash
pnpm demo --pretend-momo
```

## Backup

```bash
pnpm backup
```

`pnpm backup:restore backups/<file> --yes` replaces the whole database with that file, and anything sold since is lost from it. A backup holds customers' details and works only with the same `.env` ([ADR 0010](docs/adr/0010-hardening.md)).

## Test

```bash
pnpm test
```

GitHub runs the typecheck and these tests on every push to `main` and every pull request ([workflow](.github/workflows/ci.yml)).

After changing `packages/sync/sync-config.yaml`, run `pnpm stack:down` and `pnpm stack:up` so the sync service reads it.

`pnpm stack:up` also applies database migrations; after changing `packages/db/src/schema.ts`, run `pnpm db:generate`.

Uses the Chromium that Playwright manages (`pnpm exec playwright install chromium` on a new machine).
It deletes the sales and any added tills in the local test database, and refuses to run if you have added products or staff of your own. It also expects the sample products unchanged. `pnpm stack:reset` removes the database entirely.
