// Staff PINs and the cash drawer, shared by the till and the server. No I/O.
export const ROLES = ['cashier', 'manager', 'stock_keeper'] as const;
export type Role = (typeof ROLES)[number];
export const sellsAtTill = (role: string) => role === 'cashier' || role === 'manager';

export const isPin = (text: string) => /^\d{4}$/.test(text);

// Four digits can be guessed by anyone who holds the hash, however slow it is. The slowness only
// makes it take longer; see docs/adr/0007.
const ROUNDS = 100_000;
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b as ArrayBuffer), x => x.toString(16).padStart(2, '0')).join('');
async function derive(pin: string, salt: string, rounds: number) {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode(salt), iterations: rounds }, key, 256));
}

export async function hashPin(pin: string) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return `pbkdf2$${ROUNDS}$${salt}$${await derive(pin, salt, ROUNDS)}`;
}

export async function checkPin(pin: string, stored: string) {
  const [kind, rounds, salt, want] = stored.split('$');
  return kind === 'pbkdf2' && !!salt && await derive(pin, salt, Number(rounds)) === want;
}

export const MAX_WRONG = 5;
export const LOCK_MINUTES = 5;
export type Tries = { wrong: number; until: number };

/** One attempt at a PIN. While locked, nothing is accepted. */
export function pinTry(tries: Tries, right: boolean, now: number): { ok: boolean; locked: boolean; state: Tries } {
  if (now < tries.until) return { ok: false, locked: true, state: tries };
  if (right) return { ok: true, locked: false, state: { wrong: 0, until: 0 } };
  const wrong = (tries.until ? 0 : tries.wrong) + 1;
  const until = wrong >= MAX_WRONG ? now + LOCK_MINUTES * 60_000 : 0;
  return { ok: false, locked: !!until, state: { wrong, until } };
}

export type Movement = { direction: 'in' | 'out'; amount_pesewas: number };
export const expectedCash = (float: number, saleTotals: number[], movements: Movement[]) =>
  float + saleTotals.reduce((a, b) => a + b, 0) + movements.reduce((a, m) => a + (m.direction === 'in' ? m.amount_pesewas : -m.amount_pesewas), 0);
