# Point of sale for Ghana: plan and architecture

For a Claude Code agent and for the owner, Kingsley Korankye Baidu. Read all of it before writing code.
Written 29 December 2026. Working name: **Counter** (placeholder until the owner picks one).

**The aim:** a POS that looks and feels as good as the best modern software, on a core that never loses a sale or a pesewa.

## Contents

1. Product decision
2. What shops get
3. Scope by release
4. Ghana rules that shape the design
5. Architecture
6. Data model
7. Money and tax
8. Offline and sync
9. Payments
10. Hardware and printing
11. Security, privacy and fraud control
12. Design direction
13. Stack
14. Setup, skills and tools
15. Build plan
16. Testing and done
17. Risks
18. Open questions

---

## 1. Product decision

**Decided by the owner (29 December 2026): retail shops first.** That means mini-marts, provision shops, cosmetics, boutiques, hardware, and simple over-the-counter chemists. Add restaurants later.

Why (a judgement, to be tested with real shops):
- Retail has one core flow: find item, take money, update stock. It is the best place to get speed and reliability right.
- Restaurants add tables, kitchen screens, modifiers and split bills. Building both at once would weaken both.
- Full pharmacy work (prescriptions, controlled drugs) is regulated and out of scope.

**Position:** the fastest, clearest till in the shop, that keeps selling with no internet, and lets the owner see the truth from their phone.

**Market note.** Local vendors already advertise offline selling and mobile money (for example SellarPro and CliqPOS; these are their own claims, not tested). So neither one is a selling point by itself. We have to win on how well they work, on stock accuracy, on theft control and on design. **Before phase 2, visit at least five shops**, watch a busy hour, and write down what slows them and what they lose money on. Those notes outrank this document.

## 2. What shops get

| Need | What we build |
|---|---|
| Queues | Scan or tap to sell. Keyboard only works end to end. Cash sale in three actions or fewer after the last item |
| Power and internet cuts | Sells fully offline; syncs by itself; shows plainly what has not synced |
| "Did the MoMo really come?" | Payment confirmed by the provider, not by the customer's SMS. Manual entries are marked unverified |
| Missing stock and cash | Cashier PINs, shift cash-up, manager approval for voids and discounts, a log nobody can edit |
| Credit customers | Debt book: balance, limit, due date, part payments, reminder message |
| Carton, pack, piece | One product, several selling units, each with its own price and barcode |
| Items with no barcode | Large tiles, favourites, quick search by local names |
| Owner is not in the shop | Phone dashboard: today's sales, profit, cash expected, low stock, unusual actions |
| Receipts | 80mm print, or send by SMS or WhatsApp |
| Setting up | Import products from a spreadsheet; add by scanning; be selling in under 30 minutes |

## 3. Scope by release

**Release 1 (pilot-ready)**
- Sell screen: scan, search, tiles, quantity, unit, discount, hold and resume, cash and MoMo and split payment, change due.
- Products, categories, units, prices, barcodes, spreadsheet import.
- Stock: receive, adjust with a reason, stock take, low-stock list. Optional batch and expiry per product.
- Shifts: opening float, cash in and out, close with counted cash and difference.
- Returns and refunds (never editing a past sale).
- Customers and the debt book.
- Staff, roles, PINs, activity log.
- Receipts: print and share.
- Owner dashboard and reports: sales, profit, best and slow sellers, cashier summary, tax summary, CSV export.
- One business, one or more branches, several tills.
- Offline for at least seven days.

**Release 2:** suppliers and purchase orders, transfers between branches, loyalty, customer-facing display, GRA E-VAT integration (needs a VAT-registered pilot, see section 4).

**Later:** restaurant mode, card terminals, online ordering, accounting export.

**Not building:** holding customer money, payroll, full accounting, prescription management.

## 4. Ghana rules that shape the design

Check these again before launch. Tax rules changed on 1 January 2026.

### Tax
- VAT 15%, NHIL 2.5% and GETFund 2.5% are each calculated on the same tax-exclusive value: 20% in total. The 1% COVID levy and the VAT flat rate scheme are gone. ([GRA VAT page](https://gra.gov.gh/domestic-tax/tax-types/vat/), [EY](https://globaltaxnews.ey.com/news/2026-0163-ghanas-parliament-enacts-several-indirect-tax-related-laws-effective-1-january-2026))
- The registration threshold for **goods** is GH₵750,000 of taxable supplies a year. **Many small shops will therefore charge no VAT at all.** A "not VAT registered" mode must be first class: no tax lines, no tax wording.
- EY reports that the threshold is abolished for **services**. That may apply to this software business itself. Ask an accountant.
- Receipts and invoices from VAT-registered businesses show NHIL, GETFund and VAT on separate lines and a tax-inclusive total.
- Some goods are exempt or zero-rated (for example essential drugs; locally made sanitary towels). The GRA exemptions page still quotes the old Act, so confirm each item under Act 1151. Tax class is set **per product** and is data, not code.

### E-VAT (certified invoicing)
From the [GRA guidelines GRA/AG/2024/005](https://gra.gov.gh/wp-content/uploads/2024/07/E-VAT-GUIDELINES_20240222.pdf), June 2024. They predate Act 1151, so their tax details (such as the COVID levy) are out of date.
- A taxpayer is selected, asks, or is brought on at VAT registration. They then either use GRA's free software or integrate their own POS.
- **For integration, GRA gives the API documentation to the taxpayer**, who integrates and tests; GRA signs off. We found no public POS specification. So certification cannot be built in full until a VAT-registered pilot shop is onboarding. GRA estimates about one month for API integration.
- A certified receipt carries, among other items: business name, address and TIN; date and time; serial number; item descriptions with quantity and unit; levies, tax rate and totals; discount rate; QR code; signature; verification engine ID; encrypted data; time stamp.
- Errors and returns: **cancel the original and issue a new invoice.** After the VAT return is filed, a tax debit note is also required by the guidelines.
- A gift voucher is taxed when sold.
- Discounts count for tax only if open to every customer on the same terms.
- Records kept **at least six years**. The system must let GRA reach its logs automatically.
- If our system is down, the business must tell GRA and upload offline sales afterwards. GRA's E-VAT web page says receipts can be produced online or offline for up to 24 hours.
- Separately, Act 1151 provides for fiscal electronic devices. Whether shops must use one yet is **not confirmed**.

The GRA "Sentinal" API document that is also on the GRA site is written for payment processors, not for POS software. Do not build from it.

### Data protection
The Data Protection Act, 2012 (Act 843) requires data controllers to register with the Data Protection Commission. A replacement bill was pending in 2026 and a review was announced in November 2026. Collect only what a feature needs, record consent before sending messages, and let a business export and delete customer data (except records the tax rules require it to keep).

## 5. Architecture

```
  Till (installable web app, Windows PC or Android tablet)
  ├─ UI
  ├─ domain package (price, tax, totals: same code as server)
  ├─ local SQLite (PowerSync) + upload queue
  └─ printer / scanner / cash drawer
             │  HTTPS
             ▼
  API (Hono, TypeScript)  ── validates every write ──► PostgreSQL (row-level security)
             │                                              │
             │                                              └─► PowerSync service ──► tills
             ├─ job worker (pg-boss): reports, messages, certification
             ├─ payments adapter ──► Paystack (later Hubtel)
             └─ fiscal adapter ──► GRA E-VAT (release 2)

  Back office and owner dashboard: web, same API
  Marketing site: separate app (Sanity content, Tally form)
```

**Principles**
1. **The till never waits for the network to complete a sale.**
2. **Facts are only added, never edited.** Sales, payments, stock movements and audit entries are immutable. A correction is a new record that points to the old one.
3. **Stock on hand is the sum of movements.** Two tills can sell offline and nothing overwrites anything.
4. **Every write is safe to repeat.** The till creates the ID (UUIDv7); the server ignores a duplicate.
5. **The server checks everything**, using the same domain package. It does not trust totals from a till.
6. **Outside services sit behind adapters** (payments, tax authority, messages, printer), each with a fake for tests.

A modular monolith. No microservices.

### Repository

```
counter/
  apps/till/        Vite + React PWA: sell screen, stock, shifts, owner views
  apps/api/         Hono API, job worker, adapters
  apps/site/        marketing site (Next.js), release 1 end
  packages/domain/  money, tax, pricing, sale rules. No I/O
  packages/db/      Drizzle schema, migrations, row-level security, seed
  packages/sync/    PowerSync schema and sync rules
  packages/ui/      design tokens and components
  docs/             this document, decisions (ADRs), shop visit notes
```

## 6. Data model

Every table has `business_id`; most have `branch_id`. Times are stored in UTC with the device time and the server received time.

| Group | Tables |
|---|---|
| Organisation | business (TIN, VAT status), branch, till, user, membership (role), pin |
| Catalogue | product, category, unit (conversion to base unit), price (effective from), barcode, tax_class, tax_rate (effective from), batch |
| Selling | sale, sale_line (copies name, price, tax at time of sale), discount, payment, return |
| Money | shift, cash_movement, customer, debt_entry |
| Stock | stock_movement (sale, return, receipt, adjustment, transfer, count), stock_take, supplier |
| Compliance | fiscal_document (status, GRA identifiers, request and response), audit_event |
| Sync | rejected_write (with reason, for a manager to resolve) |

Receipt numbers: `branch-till-counter`, assigned on the till, gap-free per till, so two offline tills cannot collide. A certified invoice number from GRA, if any, is stored beside it.

## 7. Money and tax

- Money is an **integer number of pesewas**. No floating point, anywhere. Quantities are integers in the smallest unit (or thousandths for weighed goods).
- Shelf prices are **tax inclusive** by default, with a setting for exclusive.
- For an inclusive total at the standard rate: `base = total / 1.20`, then NHIL = 2.5% of base, GETFund = 2.5% of base, VAT = 15% of base. Example: GH₵120.00 gives base 100.00, NHIL 2.50, GETFund 2.50, VAT 15.00.
- Calculate tax on the invoice total for each tax class, not line by line, then share it across lines by largest remainder so the parts always add up. Confirm the rounding rule with GRA during certification.
- Rates live in `tax_rate` with a start date. A rate change is a row, not a release.
- A past sale always reprints exactly as it was.

## 8. Offline and sync

**Choice: PowerSync** (local SQLite in the browser, upload queue, replication from PostgreSQL). Its queue calls our own API, so our rules still run. Client libraries are Apache 2.0; the self-hosted service is under the Functional Source License: read it before phase 1.
- Zero was rejected: it does not take writes offline. Electric covers reads only.
- **Phase 0 spike must prove it.** If it fails, use our own outbox (Dexie) with cursor-based pull.

Rules:
- Upload in order, with idempotency keys. A rejected write never blocks the queue: it goes to `rejected_write` and shows to a manager.
- Selling below zero stock is allowed offline and reported afterwards. A shop must not refuse a customer holding the item.
- Prices and catalogue are server-owned. Sales are till-owned until accepted.
- The screen always shows sync state: synced, waiting (count), or problem.
- A new till must download the catalogue once while online.
- Ask the browser for persistent storage, and warn if it is refused.

## 9. Payments

| Method | Online | Offline |
|---|---|---|
| Cash | Recorded | Recorded |
| MoMo (MTN, Telecel, AT) | Prompt sent through Paystack; paid only when the signed webhook or a verify call says so | Cashier enters the transaction ID; marked **unverified** and listed for the owner |
| Card (external terminal) | Recorded with reference | Recorded with reference |
| Credit (debt book) | Within the customer's limit | Same, checked against the last synced balance |

- **Each business uses its own payment provider account.** Money goes to the shop, never through us. This keeps us out of holding funds.
- Provider secret keys live only on the server, encrypted. Test keys in development; the owner enters them, never the agent.
- [Paystack Charge API](https://paystack.com/docs/api/charge/) supports mobile money in Ghana. Read its current docs and fees before building. Hubtel is a second adapter later.

## 10. Hardware and printing

Target kit: Windows PC or Android tablet, 80mm thermal printer (ESC/POS), USB barcode scanner (acts as a keyboard), cash drawer wired to the printer.

- Print from the browser with WebUSB, Web Serial or Web Bluetooth, depending on the device. Always offer the system print dialog as a fallback.
- **Risk:** a web page cannot talk to a plain network printer, and browser support differs by device. **Phase 0 tests real hardware.** If it fails, wrap the till in Tauri or add a small local print service.
- Buy or borrow one printer and one scanner before phase 2.

## 11. Security, privacy and fraud control

- Roles: owner, manager, cashier, stock keeper. Least rights by default.
- Owners sign in with email and password plus a second factor. Cashiers switch with a PIN on an enrolled till; PINs are hashed and rate limited. An owner can revoke a lost till.
- PostgreSQL row-level security on every tenant table, with a test proving one business cannot read another.
- Manager approval for void, refund, price override and large discount. All logged with who, when, which till.
- The audit log is append-only, including for administrators of the app.
- Cashiers cannot see cost price or profit.
- Never store card numbers. No secrets in the repository.
- Daily encrypted database backups with point-in-time recovery, and a **restore rehearsed** before the pilot.

## 12. Design direction

**Modern, soft and visual.** The owner rejected a first "precise instrument" design as rigid (29 December 2026). **The owner approved the second direction, in `mockups/`, on 29 December 2026. Build to match it** (run `index.html` through a local web server to review). The same seven qualities as the website briefs apply: strong visual hierarchy, excellent typography, responsive layouts, thoughtful animation, good interactions, professional branding, excellent mobile experience.

- **Photos everywhere they help:** product cards, cart lines, categories, best sellers. Real shops need a quick way to add a product photo from a phone, and a good placeholder when there is none. Photos must be cached on the till so they show offline.
- Type: Plus Jakarta Sans, tabular figures for money.
- Surfaces: large rounded corners, soft shadows instead of borders, pill buttons, one accent colour (green by default; blue and coral offered).
- Charts: ApexCharts (smooth area, donut, sparklines).
- Motion with GSAP: entrances, a photo flying to the cart, counting totals. No motion on keyboard actions, respect reduced motion, and every entrance must finish even if frames are throttled. Motion must never delay a sale.
- Icons: Phosphor duotone.
- Touch targets at least 44px. Full keyboard operation. Test contrast on a cheap screen in bright light.
- Sell screen on a tablet or PC: cart on one side, products on the other. Phone: bottom cart button that opens a full-screen cart.
- Empty, loading, offline and error states are designed, not left over.
- Language: plain English, short words, kept in one place so local languages can be added.

**Mock-ups first** for any new screen. The owner approves before it is built for real.

## 13. Stack

Versions on npm on 29 December 2026. Check again at install and read the docs for new major versions (Hono 5, TypeScript 7, Motion 15, React Router 8).

| Part | Choice |
|---|---|
| Language | TypeScript (7.1.2; drop to the last 6.x if tooling breaks), pnpm workspaces, Node 24 |
| Till | Vite 8.4.6, React 19.3.1, TanStack Router, TanStack Table and Virtual, Zustand for cart state |
| UI | Tailwind 4.3.5, shadcn components, restyled; ApexCharts for charts, GSAP for motion |
| Local data and sync | @powersync/web 2.7.2, service-worker via vite-plugin-pwa |
| API | Hono 5.0.6, Zod 4, Better Auth (organisation and two-factor) |
| Database | PostgreSQL 17, Drizzle ORM, SQL migrations |
| Jobs | pg-boss |
| Printing | @point-of-sale/receipt-printer-encoder |
| Tests | Vitest, fast-check (money and tax), Playwright (including offline) |
| Marketing site | Next.js 16, GSAP, React Bits, Sanity for text and help articles, Tally for demo requests |
| Errors and uptime | Choose in phase 1; scrub personal data |

Sanity, Tally, GSAP and React Bits belong to the **marketing site** only. Shop data never goes into Sanity, and the till stays light.

**Hosting:** decide in phase 1. The API, database and PowerSync need always-on hosting with point-in-time recovery, in a region close to Ghana. Compare real prices and latency from Accra then. Vercel's free plan is for non-commercial use, so do not plan the product on it.

## 14. Setup, skills and tools

Already installed on this Mac: `taste-skill` plugin 2.6.0, `web-design-guidelines`, `emil-design-eng`, `impeccable`, Node 24.11.1, pnpm, Docker, PostgreSQL 17 tools.

Create the project in `~/Documents/counter` as its own git repository. Keep this document in `docs/`.

Install inside the project:

```bash
npx skills add powersync-ja/agent-skills --skill powersync -a claude-code
```

```bash
npx skills add supabase/agent-skills --skill supabase-postgres-best-practices -a claude-code
```

```bash
npx skills add better-auth/skills --skill '*' -a claude-code
```

```bash
npx skills add vercel-labs/agent-skills --skill vercel-react-best-practices --skill vercel-composition-patterns -a claude-code
```

```bash
npx skills add greensock/gsap-skills --skill '*' -a claude-code
```

```bash
claude mcp add --scope project playwright -- npx @playwright/mcp@latest
```

Read each downloaded skill before trusting it. If a skill name has changed, run `npx skills add <repo> --list`.

### Which guidance wins
1. This document.
2. Correctness rules in sections 5 to 11 over anything visual.
3. `taste-skill:design-taste-frontend` leads design.
4. `taste-skill:taste-copywriting` for all visible text.
5. `emil-design-eng` for interaction feel.
6. `impeccable` and `web-design-guidelines` as reviews after each screen.

### How the agent works
- Stop at the end of every phase with screenshots or a demo, and wait for approval.
- Tests first for money, tax, stock and sync.
- Write a short decision record in `docs/adr/` for each real choice.
- Never enter passwords or live payment keys. No commit, push or deployment without the owner's yes.
- Treat tax and legal points here as requirements to confirm, not as legal advice.
- Never describe the product as "GRA certified" unless GRA has signed it off.

## 15. Build plan

Each phase ends in something the owner can try.

| Phase | Work | Stop and show |
|---|---|---|
| 0. Prove the risks | Spikes: PowerSync offline and reconnect; printing and drawer on real hardware; Paystack test-mode MoMo. Design mock-ups | Demo of each spike; mock-ups for approval |
| 1. Foundation | Repository, database, security rules, sign-in, domain package for money and tax, tokens and components, CI | Tests passing; component page |
| 2. Selling | Catalogue, import, sell screen, cash, receipts, offline | Sell offline, reconnect, see it arrive once |
| 3. Control | Stock, shifts, returns, roles, PINs, audit log | A full shop day, with cash-up |
| 4. Money | MoMo, debt book, owner dashboard and reports | Test MoMo sale; dashboard on a phone |
| 5. Harden | Sync chaos tests, speed on cheap hardware, backup restore, security review, accessibility | Results, with anything that failed |
| 6. Pilot | One shop, running beside their current method for two weeks | Daily log of problems and fixes |
| 7. Sell it | Marketing site, help pages, pricing. Then E-VAT with a VAT-registered customer | Live site |

No dates are given: they depend on the owner's time and on finding a pilot shop.

## 16. Testing and done

Release 1 is done when:
- [ ] No sale is lost or duplicated in repeated tests that cut the network, close the tab and restart the device mid-sale.
- [ ] Seven days of offline sales sync correctly.
- [ ] Property tests show totals, taxes and change always add up to the pesewa.
- [ ] One business cannot read or change another's data.
- [ ] On the target device with 10,000 products: scan to line under 100ms, search results under 150ms, app opens offline in under 2 seconds.
- [ ] A new cashier completes a sale, a discount request and a return after ten minutes of showing.
- [ ] A new shop can import products and sell within 30 minutes.
- [ ] A database restore has been rehearsed.
- [ ] Keyboard-only selling works; text contrast meets WCAG AA.
- [ ] `web-design-guidelines` and `impeccable` findings fixed or explained.

## 17. Risks

| Risk | What we do |
|---|---|
| Browser cannot drive the printer | Test in phase 0; Tauri or local print service |
| Browser storage cleared, unsynced sales lost | Persistent storage, sync early, visible warning, install as an app |
| GRA specification differs from our assumptions | Fiscal adapter; store raw facts; no certification claims early |
| Mandatory certification blocks offline printing | Keep "certification pending" state; confirm with GRA what may be printed |
| No pilot shop | Start shop visits during phase 1 |
| Support load | Good import, clear errors, a way to view a till's sync state remotely |
| Solo developer, large scope | Release 1 list is fixed; new ideas go to release 2 |

## 18. Open questions for the owner

1. Do you know a shop owner who would try this? What do they sell, and are they VAT registered?
2. What name do you want?
3. What devices will you test on, and can you get a thermal printer and scanner?
4. Is this a product to sell by subscription, a portfolio piece, or both?
5. How many hours a week can you give it, and what can you spend on hosting and hardware?
6. Do you have, or will you open, a Paystack account for test mode?
7. Do you have a registered business?

Defaults if unanswered: the name "Counter", a portfolio piece built to sellable standard, test-mode payments only.
