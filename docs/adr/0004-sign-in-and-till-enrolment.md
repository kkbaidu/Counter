# ADR 0004: Owner sign-in and till enrolment

Date: 29 December 2026. Status: proposed, waiting for the owner.

## Decisions

- **Owners** sign in with email, password (12 characters or more) and an authenticator app (Better Auth).
  There is no public sign-up; `pnpm owner:create` makes an account on the server.
- **Roles** live in our own `membership` table under row-level security, not in Better Auth's organisation plugin,
  which would add a second idea of "business". Only an owner can enrol or turn off a till.
- **Tills** are enrolled with a one-time code (10 characters, 10 minutes). The till gets its own random secret and
  trades it for a 5-minute token. The server keeps only hashes.
- **Turning a till off** stops new tokens and uploads at once. Its unsent sales stay on it and go up if it is enrolled
  again. A code for a different till is not accepted while sales are waiting.
- **Receipt numbers** carry on after a wiped till is enrolled again, from the highest the server has seen.
- **Two database users.** `counter_auth` handles sign-in and cannot read sales. `counter_app` cannot read
  passwords or sessions.
- The development token endpoint is gone.

## Limits

- **A turned-off till keeps what it already has**, and can go on downloading for up to 5 minutes. A thief has the
  catalogue and past sales on the device.
- The till's secret sits in its local database. Anyone with the device, or script running in the till's page, can
  read it. Turning the till off is the remedy.
- A wiped till's unsent sales are lost, and their receipt numbers may be issued again.
- A trusted device skips the authenticator code for 30 days if the sign-in asks for it (Better Auth's default).
- Sign-in attempts share **one limit for everyone**, because no address header is trusted. Someone hammering it can
  keep the owner out for a while. When the API goes behind a proxy, set `ipAddressHeaders` to the proxy's header.
  `/till/enrol` and `/till/token` have no limit; their codes and secrets are too long to guess.
- Sync tokens are still signed with a shared secret. Production needs an asymmetric key (ADR 0001).
- No password reset (there is no email sending yet), and no screen for the owner. The routes are
  `POST /owner/tills/:tillId/enrolment-code` and `POST /owner/tills/:tillId/revoke`.
- Tills themselves are still sample data; nothing creates one yet.

## Not in this step

**Cashier PINs.** The plan wants cashiers to switch with a PIN, and the till must work offline, so PIN hashes have to
be on the device, where a short PIN can be guessed by trying them all. That needs its own decision, and the screen
needs an approved mock-up.

## Owner screens (added later)

- A second page of the web app (`apps/till/office.html`, React). The till's offline cache leaves it out: it needs the internet.
- It calls the API on its own address (the web server passes `/api` and `/owner` on), so the session cookie is same-origin and no cross-origin access is opened. The page's local addresses are listed as trusted origins. A deployment needs its own address added there and the same pass-through.
- New routes, all for a signed-in owner of the business named: list tills, list flagged sales, add a till. `/owner/me` says who is signed in.
- An owner can add a till (the server gives it the branch's next code) but cannot rename or remove one, and cannot add a branch.
- No "trust this device" and no password reset yet.
