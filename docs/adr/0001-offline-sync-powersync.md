# ADR 0001: PowerSync for offline selling

Date: 29 December 2026. Status: proposed, waiting for the owner.

## Decision

Use PowerSync (self-hosted Open Edition, PostgreSQL) as the plan says. Do not build our own Dexie outbox.

## Licence

The plan says the self-hosted service is under the Functional Source License. That is out of date.

| Part | Version used | Licence | Checked in |
|---|---|---|---|
| Service (`journeyapps/powersync-service`) | 1.32.4 | Apache-2.0 | the image's `package.json`; the repository's `LICENSE` |
| `@powersync/web`, `@powersync/common` | 2.7.2, 2.5.1 | Apache-2.0 | npm metadata |
| `@journeyapps/wa-sqlite` | 2.0.11 | MIT | package `LICENSE` |

- [PowerSync's FSL page](https://www.powersync.com/legal/fsl) says the service moved to Apache 2.0 on 3 November 2026.
  Older releases may still be under the FSL, which forbids competing with PowerSync. So pin a recent image, never `latest`,
  and check the licence when upgrading.
- Cloud and Enterprise features are commercially licensed. We use none. Custom write checkpoints are one of them,
  so uploads must be written to PostgreSQL before the API answers (no job queue in between).
- This is an engineering reading, not legal advice.

## Evidence

Chromium, a real network cut (every socket through a proxy is destroyed), a real browser profile on disk,
and `kill -9` for crashes. 13 browser tests and 6 unit tests, all passing; the browser tests also passed
4 times in a row (52 of 52).

| Case | Result |
|---|---|
| Sales made offline, then reconnect | arrive once, stock and totals match |
| Tab closed and browser restarted while offline; app reopened with no network | pass |
| Browser killed just after "sale complete", three times | nothing lost |
| Browser killed in the middle of writing sales | each sale whole or absent, receipt numbers without gaps |
| Server saved the sale, reply lost (four times) | uploaded again, counted once |
| Browser killed after the server saved, before the till heard | counted once |
| Same upload sent 20 times at the same moment | 1 applied, 19 duplicates |
| Same sale id with different contents | refused and kept |
| Two tills offline, reconnect together | 50 of 50, each till sees the other's |
| Two tabs of one till, one closed | 45 of 45 |
| A refused sale in the middle of the queue | kept with its full contents; later sales still go |
| PostgreSQL restarted | sales stay queued, then arrive |
| PowerSync service down | uploads to our API still arrive |
| 500 sales offline | saved in 1.1 to 1.5 s, delivered in 4 to 9 s on this Mac |

## What makes "exactly once" true

PowerSync delivers **at least** once. Exactly once is our job, and these parts must survive into the real build:

1. The till makes a UUIDv7 for each sale. It is the primary key on the server.
2. One local transaction holds the sale and its lines; the API applies it in one database transaction.
3. An advisory lock on the sale id serialises simultaneous copies; a repeat with the same contents is a no-op.
4. Stock movements are written by the server, one per sale line (unique).
5. Only bad data is refused. Any other failure returns an error, so the till keeps the sale and retries.

## What we learned (carry into Phase 1 and 2)

- **Clear the cart only after the local write commits.** The first version of the test till cleared it before,
  and closing the tab at once lost the sale. A test caught it.
- **A refused sale disappears from the till's sales list** once it syncs, because PowerSync makes local data match
  the server. `rejected_write` therefore stores the whole payload, and the manager screen must show it and let
  them act. The receipt is already in the customer's hand.
- **The PowerSync service exits when PostgreSQL restarts.** It needs a restart policy and monitoring in production.
- **Never `TRUNCATE` a synced table.** In one run the server held no sales after a `TRUNCATE`, but new tills still
  received 50 of them until the sync storage was rebuilt. Cause not investigated. Row deletes did not show this.
- **Name the storage engine** (`OPFSCoopSyncVFS`). `'auto'` can fall back to memory, which loses unsynced sales.
- The upload function needs its retry and throttle settings in the same object passed to `connect()`.
  A second argument is silently ignored.

## Not proven

- Android tablet, Windows PC, Safari or Firefox; only headless Chromium on a Mac.
- A real power cut. Killing the browser does not prove the disk kept the data.
- Seven days offline, or storage being evicted by the browser. The till asks for persistent storage and warns if refused;
  if the browser data is cleared, unsynced sales are gone. No sync tool can prevent that.
- A till whose local data was wiped before uploading would reuse receipt numbers. The server refuses them and keeps
  the sales for a manager; enrolment should hand out a fresh till code.
- 10,000 products, a slow or metered connection, app updates while sales are queued, schema changes.
- Prices: the server checks that a sale adds up, not that the price matches the catalogue (it may have changed
  while the till was offline). Decide the rule with the owner.

## Not built (on purpose)

Sign-in and till enrolment (a development-only token endpoint stands in), row-level security, VAT, Drizzle,
payments other than cash, printing, and the approved UI. Development uses a shared-secret token (HS256);
production needs asymmetric keys.

## Fallback

Our own outbox (Dexie) would still need everything in "What makes exactly once true", plus a pull protocol with
cursors, multi-tab coordination and conflict handling that PowerSync gives us. Nothing found here justifies that.
Revisit if the service's licence changes, or if tests on the real till hardware fail. Because tills upload to our
own API, the server side would carry over.
