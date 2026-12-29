// Who may sign in, enrol a till and turn one off (plan, section 11).
import type { APIRequestContext } from '@playwright/test';
import pg from 'pg';
import { uuidv7 } from 'uuidv7';
import { API, SHOP, enrolmentCode, expect, expectExactly, makeOwner, numbers, saleOps, test, tillId, tillLogin, totp } from './harness.ts';

const origin = { origin: API };
const post = (request: APIRequestContext, path: string, data: object, headers: Record<string, string> = {}) =>
  request.post(API + path, { data, headers: { ...origin, ...headers } });

/** A sign-in step, waiting out the rate limit that the tests before it used up. */
async function signInStep(request: APIRequestContext, path: string, data: object) {
  for (;;) {
    const res = await post(request, `/api/auth${path}`, data);
    if (res.status() !== 429) return res;
    await new Promise(ok => setTimeout(ok, 1000 * Number(res.headers()['x-retry-after'] ?? 10)));
  }
}

/** Signs in and, unless told not to, sets up the second factor. */
async function signedIn(request: APIRequestContext, business = SHOP, role = 'owner', secondFactor = true) {
  const owner = await makeOwner(business, role);
  expect((await signInStep(request, '/sign-in/email', owner)).status()).toBe(200);
  let secret = '';
  if (secondFactor) {
    const set = await (await signInStep(request, '/two-factor/enable', { password: owner.password })).json();
    secret = new URL(set.totpURI).searchParams.get('secret')!;
    expect((await signInStep(request, '/two-factor/verify-totp', { code: totp(secret) })).status()).toBe(200);
  }
  return { ...owner, secret };
}
const codeFor = (request: APIRequestContext, till: string, businessId = SHOP) =>
  post(request, `/owner/tills/${tillId(till)}/enrolment-code`, { businessId });

test('nobody can sign themselves up, and the development token is gone', async ({ request }) => {
  const res = await signInStep(request, '/sign-up/email', { email: `x${uuidv7()}@example.test`, password: uuidv7(), name: 'X' });
  expect(res.status()).toBe(400);
  expect((await request.get(`${API}/dev/token?till=MAD-1`)).status()).toBe(404);
});

test('an owner needs a second factor before touching tills, and then must give it at sign-in', async ({ request, playwright, sql }) => {
  test.setTimeout(60_000);
  expect((await codeFor(request, 'MAD-1')).status()).toBe(401);
  const owner = await signedIn(request, SHOP, 'owner', false);
  expect((await codeFor(request, 'MAD-1')).status()).toBe(403);
  const set = await (await signInStep(request, '/two-factor/enable', { password: owner.password })).json();
  const secret = new URL(set.totpURI).searchParams.get('secret')!;
  await signInStep(request, '/two-factor/verify-totp', { code: totp(secret) });
  expect((await codeFor(request, 'MAD-1')).status()).toBe(200);

  const fresh = await playwright.request.newContext();
  const step = await (await signInStep(fresh, '/sign-in/email', owner)).json();
  expect(step.twoFactorRedirect).toBe(true);
  expect((await codeFor(fresh, 'MAD-1')).status()).toBe(401);
  await fresh.dispose();
});

test('a cashier account cannot make codes or turn tills off', async ({ request, sql }) => {
  await signedIn(request, SHOP, 'cashier');
  expect((await codeFor(request, 'MAD-1')).status()).toBe(403);
  expect((await post(request, `/owner/tills/${tillId('MAD-1')}/revoke`, { businessId: SHOP })).status()).toBe(403);
});

test('an owner cannot reach another business\'s till', async ({ request, sql }) => {
  const other = uuidv7();
  await sql.query("INSERT INTO business (id, name) VALUES ($1, 'Another shop')", [other]);
  await signedIn(request, other);
  expect((await codeFor(request, 'MAD-1', SHOP)).status()).toBe(403);
  expect((await codeFor(request, 'MAD-1', other)).status()).toBe(404);
});

test('a code works once, not after it expires, and is stored only as a hash', async ({ request, sql }) => {
  await signedIn(request);
  const { code } = await (await codeFor(request, 'MAD-1')).json();
  const first = await post(request, '/till/enrol', { code: code.toLowerCase() });
  expect(await first.json()).toMatchObject({ tillId: tillId('MAD-1'), tillCode: 'MAD-1', lastReceiptNo: 0 });
  expect((await post(request, '/till/enrol', { code })).status()).toBe(401);
  const late = await enrolmentCode(sql, 'MAD-1', -1);
  expect((await post(request, '/till/enrol', { code: late })).status()).toBe(401);
  expect((await post(request, '/till/enrol', { code: 'ZZZZZ-ZZZZZ' })).status()).toBe(401);
  const stored = JSON.stringify((await sql.query('SELECT * FROM enrolment_code, till_credential')).rows);
  expect(stored).not.toContain(code.replace('-', ''));
  expect((await sql.query('SELECT action FROM audit_event ORDER BY at')).rows.map(r => r.action))
    .toEqual(['enrolment code made', 'till enrolled']);
});

test('turning a till off stops its token and its uploads at once', async ({ request, sql }) => {
  await signedIn(request);
  const till = await tillLogin(request, sql, 'MAD-1');
  expect((await post(request, `/owner/tills/${till.tillId}/revoke`, { businessId: SHOP })).status()).toBe(200);
  expect((await post(request, '/till/token', {}, { authorization: `Device ${till.credential}` })).status()).toBe(401);
  // a token issued before it was turned off is no use either
  const sent = await post(request, '/upload', { ops: saleOps(till.tillId) }, { authorization: `Bearer ${till.token}` });
  expect(sent.status()).toBe(401);
  expect((await sql.query('SELECT 1 FROM sale UNION ALL SELECT 1 FROM rejected_write')).rowCount).toBe(0);
});

test('a turned-off till keeps its unsent sales, and sends them once enrolled again', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.cut();
  await till.tapSale();
  await sql.query('UPDATE till_credential SET revoked_at = now() WHERE till_id = $1', [tillId('MAD-1')]);
  net.restore();
  await expect(till.page.locator('#sync')).toContainText('turned off');
  await expect(till.page.getByRole('button', { name: 'Complete cash sale' })).toBeDisabled();
  expect(await till.waiting()).toBe(1);
  await till.giveCode(await enrolmentCode(sql, 'MAD-1'));
  await expect(till.page.locator('#sync')).toHaveText('Synced');
  await expectExactly(sql, numbers('MAD-1', 1, 1));
});

test('a wiped till that is enrolled again does not reuse receipt numbers', async ({ net, sql, device }) => {
  const first = await device().enrol();
  await first.sell(3);
  await expectExactly(sql, numbers('MAD-1', 1, 3));
  const wiped = await device().enrol(false); // a new, empty browser profile
  await wiped.sell(1);
  expect(await wiped.receipts()).toContain('MAD-1-000004');
});

test('the parts that handle sales cannot read passwords, and the sign-in part cannot read sales', async () => {
  for (const [user, password, table] of [['counter_app', process.env.PG_APP_PASSWORD, 'account'], ['counter_auth', process.env.PG_AUTH_PASSWORD, 'sale']]) {
    const db = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user, password });
    await db.connect();
    await expect(db.query(`SELECT * FROM ${table}`)).rejects.toThrow('permission denied');
    await db.end();
  }
});

test('guessing passwords is slowed, whatever address the caller claims to be', async ({ request }) => {
  const seen: number[] = [];
  for (let i = 0; i < 6; i++) {
    const res = await post(request, '/api/auth/sign-in/email', { email: 'nobody@example.test', password: uuidv7() },
      { 'x-forwarded-for': `203.0.113.${i}` });
    seen.push(res.status());
  }
  expect(seen).toContain(429);
});
