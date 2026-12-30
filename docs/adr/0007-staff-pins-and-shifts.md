# 0007: Staff PINs, shifts and the cash drawer

Date: 2026-12-30. Status: accepted (screens approved from the mock-up).

## Decisions

- **Off until used.** A shop with no cashier or manager sells without PINs or shifts.
- **PINs are checked on the till**, so they work offline. The till holds a salted PBKDF2 hash of each.
  A locked screen is the result of every reload: who is signed in is never saved.
- **Five wrong tries lock that person for 5 minutes on that till.** A manager can unlock.
- **One shift is one drawer and one cashier.** Another cashier cannot sell on it. A manager can count
  and close it.
- **The count comes first.** The till shows what should be there only after the count is submitted.
- **Drawer records are only ever added** (`shift`, `cash_movement`, `shift_close`, `till_event`), each
  uploaded on its own in the order it happened. The owner's figure for what should be in the drawer is
  worked out again on the server from the sales and movements that arrived.
- **A sale is never refused over staff.** One with nobody signed in, or a discount no manager approved,
  is kept and flagged.

## Limits, on purpose

- **A 4-digit PIN does not protect against someone who takes the device** and reads its database: ten
  thousand guesses are quick, and the lock is only in the app. PINs keep colleagues honest at the
  counter. Turn off a lost till, and give people new PINs.
- The server cannot prove who typed a PIN. Approvals and "closed by" are what the till reports.
- One discount (5% off the sale). Voids of a completed sale and returns are not built.
