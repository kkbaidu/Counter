# 0009: MoMo, card, split payments, the debt book and the owner's reports

Date: 30 December 2026. Status: built, not yet tried against Paystack itself.

## Decisions

- **Each shop uses its own Paystack account.** The money never passes through Counter. The owner pastes the secret key once; it is stored sealed (AES-256-GCM, with a key derived from `BETTER_AUTH_SECRET`) and never sent back to a browser. Only `sk_test_` keys are accepted for now. Changing `BETTER_AUTH_SECRET` means every shop enters its key again.
- **Only the server can say a MoMo payment is confirmed.** It does so when Paystack's signed webhook or a verify call says so, for the same amount, and one request confirms one payment. Whatever a till sends in `confirmed` is ignored.
- **The request is written down before Paystack is asked**, so an answer can never arrive for something nobody knows about. A request that was paid but has no sale is listed for the owner.
- **No internet, no request.** The cashier types the transaction ID from the shop's own MoMo message. It is saved as *not verified* and listed until the owner says they found it or not. That answer is only recorded: the sale is not reversed.
- **Card is recorded, not taken.** The cashier uses the card machine first and marks it approved.
- **Credit has a limit and days to pay.** Going over, or selling to someone who is late, needs a manager's PIN. Repayments clear the oldest debt first. A customer added at a till starts with a limit of zero; only the owner sets limits and opening balances.
- **A return of a credit sale comes off the debt before any cash leaves the drawer.**
- **Debt entries and the owner's MoMo decisions are append-only.** What a customer owes is worked out from sales, returns and entries, not stored.
- **A drawer only holds cash.** MoMo, card and credit are left out of what should be in it; cash repayments are added.

## Known limits

- The Paystack calls were written without reading Paystack's current documentation (its site refused the request) and have only run against `scripts/fake-paystack.mjs`. Check them with a test key before relying on them, including whether Telecel asks for a code.
- The webhook needs the server to be on the internet. Until then, a payment is confirmed only while the till is waiting on it.
- Days and hours are UTC, which is Ghana's time.
- Profit uses the latest cost entered on a delivery, and leaves out products with none. It is a guide, not accounts.
- The tax figures are a record of what the tills charged, not a GRA return.
- A till that is offline checks a limit against what it last received, so two tills can together pass it. The server flags the sale.
