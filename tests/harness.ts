import { test as base, chromium, expect, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { uuidv7 } from 'uuidv7';
import { GHANA_RATES, hashPin, recordSale, type PriceLine } from '../packages/domain/src/index.ts';
import { startFakePaystack } from '../scripts/fake-paystack.mjs';
import { startNetwork } from '../scripts/net.mjs';
import { startServers } from '../scripts/servers.mjs';
import { createOwner } from '../apps/api/src/owner.ts';
import { hash, newCode, plain } from '../apps/api/src/secrets.ts';
import type { APIRequestContext } from '@playwright/test';

process.loadEnvFile(new URL('../.env', import.meta.url));
export const APP = 'http://localhost:5190';
export const PRODUCT = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`;

export const SHOP = '00000000-0000-4000-8000-000000000001';

/** One upload as a till would send it. */
export function saleOps(tillId: string, head: Record<string, unknown> = {},
  items: (PriceLine & { product_id: string })[] = [{ product_id: PRODUCT(3), qty: 2, unit_price_pesewas: 1500, tax_class: 'standard' }]) {
  const id = uuidv7(), device_time = '2026-12-29T10:00:00.000Z';
  const { sale, lines } = recordSale({ lines: items, date: device_time.slice(0, 10), vat_registered: true, rates: GHANA_RATES });
  return [
    { op: 'PUT', table: 'sale', id, data: { till_id: tillId, receipt_no: 'MAD-1-000001', device_time, ...sale, ...head } as Record<string, unknown> },
    ...lines.map((l, i) => ({ op: 'PUT', table: 'sale_line', id: uuidv7(), data: { sale_id: id, product_id: items[i]!.product_id, name: 'Item', ...l } as Record<string, unknown> })),
    { op: 'PUT', table: 'payment', id: uuidv7(), data: { sale_id: id, method: 'cash', amount_pesewas: sale.total_pesewas } as Record<string, unknown> },
  ];
}

export const API = 'http://127.0.0.1:56060';
export const tillId = (code: string) => `00000000-0000-4000-8000-0000000000a${code.endsWith('2') ? 2 : 1}`;

/** An enrolment code, put straight into the database as the owner's request would. */
export async function enrolmentCode(sql: pg.Client, till: string, minutes = 10) {
  const code = newCode();
  await sql.query(`INSERT INTO enrolment_code (code_hash, business_id, till_id, expires_at)
    VALUES ($1,$2,$3, now() + make_interval(mins => $4))`, [hash(plain(code)), SHOP, tillId(till), minutes]);
  return code;
}

/** Enrols a till without a browser and returns what it would hold. */
export async function tillLogin(request: APIRequestContext, sql: pg.Client, till: string) {
  const enrolled = await (await request.post(`${API}/till/enrol`, { data: { code: await enrolmentCode(sql, till) } })).json();
  const { token } = await (await request.post(`${API}/till/token`, { headers: { authorization: `Device ${enrolled.credential}` } })).json();
  return { ...enrolled, token } as { token: string; tillId: string; credential: string };
}

/** A test account with a password nobody keeps. */
export async function makeOwner(business: string, role = 'owner') {
  const account = { email: `${randomBytes(8).toString('hex')}@example.test`, password: randomBytes(18).toString('base64url') };
  await createOwner({ ...account, name: 'Test', businessId: business, role });
  return account;
}

/** A person who works the till, put straight into the database as the owner's request would. */
export async function makeStaff(sql: pg.Client, name: string, role: 'cashier' | 'manager' | 'stock_keeper', pin: string) {
  return (await sql.query('INSERT INTO staff (business_id, name, role, pin_hash) VALUES ($1,$2,$3,$4) RETURNING id', [SHOP, name, role, await hashPin(pin)])).rows[0].id as string;
}

/** Signs a new owner of the sample shop in to the owner screens, second factor and all. */
export async function ownerSignIn(page: Page, hash: string) {
  const owner = await makeOwner(SHOP);
  const press = async (name: string) => {
    for (;;) {
      const answered = page.waitForResponse(r => r.url().includes('/api/auth/') && r.request().method() === 'POST');
      await page.getByRole('button', { name, exact: true }).click();
      const res = await answered;
      if (res.status() !== 429) return;
      await page.waitForTimeout(1000 * Number(res.headers()['x-retry-after'] ?? 10));
    }
  };
  await page.goto(`${APP}/office.html${hash}`);
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password', { exact: true }).fill(owner.password);
  await press('Sign in');
  await page.getByLabel('6-digit code').fill(totp((await page.locator('.key').innerText()).replace(/\s/g, '')));
  await press('Turn on');
  await page.getByRole('button', { name: 'I’ve saved them' }).click();
}

/** The six digits an authenticator app would show for this secret. */
export function totp(secret: string) {
  const bits = [...secret.replace(/=+$/, '')].map(c => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from(bits.match(/.{8}/g)!.map(b => parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(step).digest();
  return String((mac.readUInt32BE(mac[mac.length - 1]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

type Net = Awaited<ReturnType<typeof startNetwork>>;

/** One physical till: its own browser profile on disk, which survives closing and killing the browser. */
export class Device {
  context!: BrowserContext;
  page!: Page;
  dir = mkdtempSync(join(tmpdir(), 'counter-till-'));
  code: string;
  errors: string[] = [];
  sql: pg.Client;
  constructor(code: string, sql: pg.Client) { this.code = code; this.sql = sql; }

  async open() {
    this.context = await chromium.launchPersistentContext(this.dir);
    this.page = await this.newTab();
    return this;
  }
  async newTab() {
    const page = await this.context.newPage();
    page.on('pageerror', e => this.errors.push(e.message));
    page.on('dialog', d => { this.errors.push(d.message()); void d.dismiss(); });
    await page.goto(`${APP}/?till=${this.code}`);
    await page.waitForFunction(() => 'counter' in window);
    return page;
  }
  async giveCode(code: string) {
    await this.page.getByLabel('Enrolment code').fill(code);
    await this.page.getByRole('button', { name: 'Enrol this till' }).click();
  }
  /** First start, with internet: install the app, enrol and download the catalogue. */
  async enrol(expectEmpty = true) {
    await this.open();
    await this.giveCode(await enrolmentCode(this.sql, this.code));
    await expect(this.page.locator('#sync')).toHaveText('Synced');
    // a shop with staff stops at the sign-in screen instead
    await expect(this.page.locator('#products').getByRole('button', { name: 'Spaghetti 500g' })
      .or(this.page.getByRole('heading', { name: 'Who’s selling?' }))).toBeVisible();
    await this.page.evaluate(() => navigator.serviceWorker.ready);
    // the previous test's sales are cleared on the server; wait until that has reached this new till
    if (expectEmpty) await expect.poll(() => this.receipts()).toEqual([]);
    return this;
  }
  async close() { await this.context.close(); }
  /** Like pulling the plug: every process of this browser is killed without warning. */
  async kill() {
    const gone = new Promise(ok => this.context.once('close', ok));
    execFileSync('pkill', ['-9', '-f', this.dir]);
    await gone;
  }
  async dispose() { await this.context?.close().catch(() => {}); rmSync(this.dir, { recursive: true, force: true }); }

  /** A sale made by tapping, as a cashier would. */
  async tapSale(page = this.page, ...products: string[]) {
    for (const name of products.length ? products : ['Sugar bread']) await page.locator('#products').getByRole('button', { name }).click();
    await page.getByRole('button', { name: 'Take payment' }).click();
    await page.getByRole('button', { name: 'Complete sale' }).click();
    await page.getByRole('button', { name: 'New sale' }).click();
    await expect(page.locator('#cart li')).toHaveCount(0);
  }
  /** The same code path without the clicks, for volume. */
  sell(count: number, page = this.page) {
    return page.evaluate(async ({ count, product }) => {
      const { completeSale } = (window as any).counter;
      const ids: string[] = [];
      for (let i = 0; i < count; i++) ids.push((await completeSale([{ product_id: product, name: 'Sugar bread', qty: 2, unit_price_pesewas: 1500, tax_class: 'standard' }])).id);
      return ids;
    }, { count, product: PRODUCT(3) });
  }
  waiting(page = this.page) { return page.evaluate(() => (window as any).counter.queueLength() as Promise<number>); }
  /** Receipt numbers this till holds, read from its own database. */
  receipts(page = this.page) {
    return page.evaluate(async () => (await (window as any).counter.db.getAll('SELECT receipt_no FROM sale ORDER BY receipt_no')).map((r: any) => r.receipt_no as string));
  }
}

export const test = base.extend<{ net: Net; sql: pg.Client; device: (code?: string) => Device }, { servers: void }>({
  servers: [async ({}, use: (value: void) => Promise<void>) => {
    // tests never reach the real Paystack
    const fake = await startFakePaystack();
    process.env.PAYSTACK_URL = fake.url;
    const stop = await startServers(); await use(); stop(); await fake.close();
  }, { scope: 'worker', auto: true }],
  net: async ({}, use) => { const n = await startNetwork(); await use(n); await n.close(); },
  sql: async ({}, use) => {
    const db = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'postgres', password: process.env.PG_ADMIN_PASSWORD });
    db.on('error', () => {});
    await db.connect();
    // the reset removes products the tests added, so it must not run over ones a person added
    const theirs = await db.query(`SELECT name FROM product WHERE business_id = '${SHOP}' AND id::text NOT LIKE '00000000-0000-4000-9000-%' AND name NOT LIKE 'Test %' LIMIT 3`);
    if (theirs.rowCount) throw new Error(`the local database has your own products (${theirs.rows.map(r => r.name).join(', ')}). The tests would clash with them.`);
    const people = await db.query(`SELECT name FROM staff WHERE business_id = '${SHOP}' AND name NOT LIKE 'Test %' LIMIT 3`);
    if (people.rowCount) throw new Error(`the local database has your own staff (${people.rows.map(r => r.name).join(', ')}). The tests would delete them.`);
    // Test reset only. DELETE, because a TRUNCATE did not reach tills through PowerSync.
    // 'replica' switches off the append-only triggers for this one session.
    await db.query(`SET session_replication_role = replica;
      DELETE FROM momo_decision; DELETE FROM momo_charge; DELETE FROM payment_account; DELETE FROM debt_entry; DELETE FROM customer; DELETE FROM audit_event; DELETE FROM enrolment_code; DELETE FROM till_credential; DELETE FROM stock_count_decision; DELETE FROM stock_movement; DELETE FROM stock_doc_line; DELETE FROM stock_doc; DELETE FROM sale_return_line; DELETE FROM sale_return; DELETE FROM sale_flag; DELETE FROM till_event; DELETE FROM cash_movement; DELETE FROM shift_close; DELETE FROM shift; DELETE FROM payment; DELETE FROM stock_movement; DELETE FROM sale_line; DELETE FROM sale; DELETE FROM rejected_write; DELETE FROM staff; DELETE FROM product_size; DELETE FROM product_photo;
      UPDATE product SET low_at = 0 WHERE low_at <> 0;
      DELETE FROM product WHERE business_id = '${SHOP}' AND name LIKE 'Test %';
      DELETE FROM till WHERE business_id = '${SHOP}' AND id NOT IN ('${tillId('MAD-1')}', '${tillId('MAD-2')}');
      SET session_replication_role = origin`);
    await use(db);
    await db.end().catch(() => {});
  },
  device: async ({ sql }, use) => {
    const made: Device[] = [];
    await use((code = 'MAD-1') => { const d = new Device(code, sql); made.push(d); return d; });
    for (const d of made) await d.dispose();
    expect(made.flatMap(d => d.errors), 'errors shown by the till').toEqual([]);
  },
});

/** The server holds exactly these sales, each once, with its lines and stock movements. */
export async function expectExactly(sql: pg.Client, receipts: string[]) {
  const rows = () => sql.query('SELECT receipt_no FROM sale ORDER BY receipt_no').then(r => r.rows.map(x => x.receipt_no));
  await expect.poll(rows, { timeout: 90_000 }).toEqual([...receipts].sort());
  const r = (await sql.query(`SELECT
      (SELECT count(*) FROM sale_line) AS lines,
      (SELECT count(*) FROM stock_movement) AS movements,
      (SELECT coalesce(sum(total_pesewas),0) FROM sale) AS sales,
      (SELECT coalesce(sum(line_total_pesewas),0) FROM sale_line) AS line_sum,
      (SELECT coalesce(sum(qty),0) FROM sale_line) + (SELECT coalesce(sum(qty),0) FROM stock_movement) AS stock_gap,
      (SELECT count(*) FROM rejected_write) AS rejected`)).rows[0];
  expect({ movements: r.movements, sales: r.sales, gap: r.stock_gap, rejected: r.rejected })
    .toEqual({ movements: r.lines, sales: r.line_sum, gap: '0', rejected: '0' });
}
export const numbers = (till: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${till}-${String(from + i).padStart(6, '0')}`);
export { expect };
