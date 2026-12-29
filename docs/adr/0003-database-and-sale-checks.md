# ADR 0003: Tenant isolation, migrations and what the server does with a sale

Date: 29 December 2026. Status: proposed, waiting for the owner.

## Isolation

- The API connects as `counter_app`, which owns nothing and cannot bypass row-level security.
- Every request runs in a transaction that names its business (`app.business_id`). With none named, nothing is visible.
- Keys are `(business_id, id)`, so a row cannot refer to another business's row. Row-level security alone does not
  stop that, because foreign keys ignore it.
- The app may read, and may add sales and what hangs off them. It cannot update, delete or truncate.
  Triggers make sales, lines, flags and stock movements append-only for the admin too.
- `tax_rate` is national and shared by all businesses, so it has no row-level security. The app can only read it.
- PowerSync reads with a role that bypasses row-level security. What a till receives is limited by
  `packages/sync/sync-config.yaml`, which is therefore part of the security boundary.
- `tests/tenancy.spec.ts` checks all of this, and fails if a new table with a `business_id` has no policy.

## Migrations

Drizzle generates SQL from `packages/db/src/schema.ts`; policies, grants, triggers and sample data are hand-written
migrations. `pnpm stack:up` applies them. Queries are still plain SQL.

## A sale that does not match the server

| What the server finds | What it does |
|---|---|
| The figures do not add up by the rules in ADR 0002 | Refuses, and keeps the upload in `rejected_write` |
| A product that is not this business's | Refuses |
| Price, tax class or VAT setting differs from the server's | Keeps the sale and adds a `sale_flag` |
| It adds up only at an earlier tax rate | Keeps the sale and adds a `sale_flag` |

The customer has already paid, and an offline till can honestly be out of date, so only impossible figures are refused.
The cost: a till that was tampered with could charge a wrong price or mark goods exempt, and it would be flagged,
not stopped. **Nothing shows the flags yet.** The manager screen must.

## Limits

- The sale's date comes from the till's clock, and it decides the tax rate.
- A discount is checked for arithmetic, not for who allowed it. Approval comes with staff sign-in.
- `/dev/token` still stands in for sign-in and till enrolment, and hands a token for any business to anyone on this
  machine. It must be gone before anything is deployed.
- The database is a new Docker project (`counter`). The spike's old volume (`counter-spike_pgdata`) is left as it was.
