// The owner's screens, driven as an owner would (approved mock-ups, pos-brief/mockups/owner.html).
import type { APIRequestContext, Page } from '@playwright/test';
import { uuidv7 } from 'uuidv7';
import { API, APP, PRODUCT, SHOP, expect, makeOwner, saleOps, test, tillId, tillLogin, totp } from './harness.ts';

/** Presses a sign-in button, waiting out the shared rate limit earlier tests may have used up. */
async function press(page: Page, name: string) {
  for (;;) {
    const answered = page.waitForResponse(r => r.url().includes('/api/auth/') && r.request().method() === 'POST');
    await page.getByRole('button', { name, exact: true }).click();
    const res = await answered;
    if (res.status() !== 429) return res;
    await expect(page.getByRole('alert')).toContainText('Too many tries');
    await page.waitForTimeout(1000 * Number(res.headers()['x-retry-after'] ?? 10));
  }
}
async function typeSignIn(page: Page, who: { email: string; password: string }) {
  await page.goto(`${APP}/office.html`);
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  return press(page, 'Sign in');
}
/** First sign-in: sets up the authenticator and lands on the till list. */
async function firstSignIn(page: Page, who: { email: string; password: string }) {
  await typeSignIn(page, who);
  await expect(page.getByRole('heading', { name: 'Protect your account' })).toBeVisible();
  const secret = (await page.locator('.key').innerText()).replace(/\s/g, '');
  await page.getByLabel('6-digit code').fill(totp(secret));
  await press(page, 'Turn on');
  await expect(page.locator('.codes li')).not.toHaveCount(0);
  await page.getByRole('button', { name: 'I’ve saved them' }).click();
  await page.getByRole('link', { name: 'Tills' }).click(); // Today is what opens
  await expect(page.getByRole('heading', { name: 'Tills' })).toBeVisible();
  return secret;
}
const card = (page: Page, name: string) => page.locator('.till').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('an owner sets up, adds a till, enrols it, turns it off and signs back in', async ({ net, sql, page, request }) => {
  test.setTimeout(150_000);
  const owner = await makeOwner(SHOP);
  const secret = await firstSignIn(page, owner);
  await expect(card(page, 'Till 1')).toContainText('Not set up');

  await page.getByRole('button', { name: 'Add a till' }).click();
  await page.getByLabel('Name').fill('Front counter');
  await page.getByRole('button', { name: 'Add till', exact: true }).click();
  await expect(card(page, 'Front counter')).toContainText('MAD-3');

  await card(page, 'Front counter').getByRole('button', { name: 'Set up' }).click();
  const code = (await page.locator('.bigcode').innerText()).trim();
  expect(code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
  expect((await request.post(`${API}/till/enrol`, { data: { code } })).status()).toBe(200);
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(card(page, 'Front counter')).toContainText('On');

  await card(page, 'Front counter').getByRole('button', { name: 'Turn off' }).click();
  await page.locator('dialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(card(page, 'Front counter')).toContainText('Turned off');

  await page.getByRole('button', { name: 'Sign out' }).click();
  await typeSignIn(page, owner);
  await page.getByLabel('6-digit code').fill(totp(secret));
  await press(page, 'Continue');
  await page.getByRole('link', { name: 'Tills' }).click();
  await expect(card(page, 'Front counter')).toContainText('Turned off');
});

test('wrong details are said plainly, and a cashier is turned away', async ({ net, sql, page }) => {
  test.setTimeout(150_000);
  const cashier = await makeOwner(SHOP, 'cashier');
  await typeSignIn(page, { ...cashier, password: 'not-the-password' });
  await expect(page.getByRole('alert')).toContainText('Email or password is wrong');
  await typeSignIn(page, cashier);
  const secret = (await page.locator('.key').innerText()).replace(/\s/g, '');
  await page.getByLabel('6-digit code').fill(totp(secret));
  await press(page, 'Turn on');
  await page.getByRole('button', { name: 'I’ve saved them' }).click();
  await expect(page.getByText('This account is not an owner')).toBeVisible();
});

test('sales that do not match the price list are shown', async ({ net, sql, page, request }) => {
  test.setTimeout(150_000);
  const till = await tillLogin(request, sql, 'MAD-2');
  const ops = saleOps(till.tillId, { receipt_no: 'MAD-2-000001' }, [{ product_id: PRODUCT(3), qty: 1, unit_price_pesewas: 1400, tax_class: 'standard' }]);
  await request.post(`${API}/upload`, { headers: { authorization: `Bearer ${till.token}` }, data: { ops } });
  await firstSignIn(page, await makeOwner(SHOP));
  await expect(page.getByText('1 sale on Till 2 needs a look.')).toBeVisible();
  await expect(card(page, 'Till 2')).toContainText('Today');
  await page.getByRole('button', { name: 'See them' }).click();
  await expect(page.locator('dialog')).toContainText('MAD-2-000001');
  await expect(page.locator('dialog')).toContainText('Item sold at GH₵14.00. Your price is GH₵15.00.');
});

test('another business cannot see or add to this one', async ({ sql, request }) => {
  const other = uuidv7();
  await sql.query("INSERT INTO business (id, name) VALUES ($1, 'Another shop')", [other]);
  const owner = await makeOwner(other);
  const headers = { origin: API };
  const step = async (path: string, data: object) => {
    for (;;) {
      const res = await request.post(`${API}/api/auth${path}`, { data, headers });
      if (res.status() !== 429) return res.json();
      await new Promise(ok => setTimeout(ok, 1000 * Number(res.headers()['x-retry-after'] ?? 10)));
    }
  };
  test.setTimeout(90_000);
  await step('/sign-in/email', owner);
  const { totpURI } = await step('/two-factor/enable', { password: owner.password });
  await step('/two-factor/verify-totp', { code: totp(new URL(totpURI).searchParams.get('secret')!) });
  await refused(request, `/owner/tills?businessId=${SHOP}`);
  await refused(request, `/owner/flags?businessId=${SHOP}`);
  const branch = '00000000-0000-4000-8000-0000000000b1';
  const add = (businessId: string) => request.post(`${API}/owner/tills`, { headers, data: { businessId, branchId: branch, name: 'planted' } });
  expect((await add(SHOP)).status()).toBe(403);
  expect((await add(other)).status()).toBe(404); // the sample shop's branch, under the other business
  expect((await sql.query("SELECT 1 FROM till WHERE name = 'planted'")).rowCount).toBe(0);
});
async function refused(request: APIRequestContext, path: string) {
  expect((await request.get(API + path)).status(), path).toBe(403);
}
