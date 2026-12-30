// MoMo, split payments, the debt book and the owner's money screens (approved mock-up, pos-brief/mockups/money.html).
// Paystack is a stand-in on this computer (scripts/fake-paystack.mjs): no real request is ever made.
import { createHmac } from 'node:crypto';
import type { Page } from '@playwright/test';
import type pg from 'pg';
import { uuidv7 } from 'uuidv7';
import { API, APP, SHOP, expect, makeStaff, ownerSignIn, saleOps, test, tillLogin } from './harness.ts';

const KEY = 'sk_test_standin12345';
const enterPin = async (page: Page, pin: string) => { for (const k of pin) await page.getByRole('button', { name: k, exact: true }).click(); };
async function openShift(t: Page) {
  await t.getByRole('button', { name: /^Test Akua/ }).click();
  await enterPin(t, '1111');
  await t.getByLabel('Money in the drawer (GH₵)').fill('100');
  await t.getByRole('button', { name: 'Open shift' }).click();
}
async function toPay(t: Page, loaves: number) {
  for (let i = 0; i < loaves; i++) await t.locator('#products').getByRole('button', { name: 'Sugar bread' }).click();
  await t.getByRole('button', { name: 'Take payment' }).click();
  return t.locator('dialog');
}
const newSale = (t: Page) => t.getByRole('button', { name: 'New sale' }).click();
async function saveKey(page: Page) {
  await page.getByLabel('Secret key').fill(KEY);
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('The key ends in 2345')).toBeVisible();
}
/** Closes the shift with this much in notes and coins, and expects it to balance. */
async function closeWith(t: Page, notes: Record<string, number>) {
  await t.getByRole('button', { name: 'Close', exact: true }).click();
  for (const [note, n] of Object.entries(notes)) await t.getByLabel(`Number of ${note}`, { exact: true }).fill(String(n));
  await t.getByRole('button', { name: 'Submit count' }).click();
  await expect(t.getByText('The drawer balances.')).toBeVisible();
}
const paid = (sql: pg.Client) => async () => (await sql.query(
  'SELECT method, amount_pesewas::int AS amount, confirmed FROM payment p JOIN sale s ON s.id = p.sale_id ORDER BY s.receipt_no, method')).rows;
const flags = async (sql: pg.Client) => (await sql.query('SELECT reason FROM sale_flag ORDER BY reason')).rows.map(r => r.reason);

test('MoMo is confirmed only by Paystack; split, typed-in and abandoned payments reach the owner', async ({ net, sql, device, page }) => {
  test.setTimeout(280_000);
  await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  await ownerSignIn(page, '#momo/paystack');
  // a live key is not taken, and no key comes back to the page
  await page.getByLabel('Secret key').fill('sk_live_abcdefgh12345');
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('Live keys are not accepted yet.')).toBeVisible();
  await saveKey(page);
  expect((await sql.query('SELECT secret_enc FROM payment_account')).rows[0].secret_enc).not.toContain('standin');
  const shop = (await page.request.get(`${APP}/owner/paystack?businessId=${SHOP}`));
  expect(await shop.text()).not.toContain('standin');

  const till = await device().enrol();
  const t = till.page;
  await openShift(t);
  const send = async (loaves: number, number: string) => {
    const d = await toPay(t, loaves);
    await d.getByRole('button', { name: 'MoMo', exact: true }).click();
    await d.getByLabel('Customer’s MoMo number').fill(number);
    await d.getByRole('button', { name: /^Send GH₵/ }).click();
    return d;
  };

  // approved on the phone
  await send(2, '024 000 0001');
  await expect(t.getByRole('heading', { name: 'Ask the customer to approve on their phone' })).toBeVisible();
  await expect(t.locator('.receipt')).toContainText('MoMo, confirmed');
  await newSale(t);

  // a code read out, wrong then right
  await send(1, '0240000002');
  await t.getByLabel('Code from the customer').fill('9999');
  await t.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(t.getByText('That code is wrong.')).toBeVisible();
  await t.getByLabel('Code from the customer').fill('1234');
  await t.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(t.locator('.receipt')).toContainText('MoMo, confirmed');
  await newSale(t);

  // declined, then cash
  await send(1, '0240000003');
  await expect(t.getByText(/^Not paid/)).toBeVisible();
  await t.getByRole('button', { name: 'Take cash instead' }).click();
  await t.getByRole('button', { name: 'Complete sale' }).click();
  await newSale(t);

  // part cash, part card
  let d = await toPay(t, 2);
  await d.getByRole('button', { name: 'Pay in two ways' }).click();
  await d.getByLabel('Cash received').fill('10');
  await d.getByRole('button', { name: 'Add this cash' }).click();
  await expect(d.getByText('Still to pay')).toBeVisible();
  await d.getByRole('button', { name: 'Card', exact: true }).click();
  await d.getByRole('button', { name: 'Card approved' }).click();
  await expect(t.locator('.receipt')).toContainText('GH₵20.00');
  await newSale(t);

  // the cashier gives up waiting, and the customer approves afterwards
  await send(3, '0240000004');
  await t.getByRole('button', { name: 'Stop waiting' }).click();
  await t.getByRole('button', { name: 'Stop and choose another way' }).click();
  await t.locator('dialog').getByRole('button', { name: 'Close' }).click();
  await t.getByRole('button', { name: 'Clear sale' }).click();
  await t.getByRole('button', { name: 'Clear sale' }).last().click();
  const orphan = (await sql.query("SELECT id FROM momo_charge WHERE status = 'pending'")).rows[0].id;
  const body = JSON.stringify({ event: 'charge.success', data: { reference: orphan, status: 'success', amount: 4500, currency: 'GHS' } });
  const hook = (key: string) => page.request.post(`${API}/paystack/webhook/${SHOP}`, {
    headers: { 'content-type': 'application/json', 'x-paystack-signature': createHmac('sha512', key).update(body).digest('hex') }, data: body });
  expect((await hook('sk_test_somebodyelse')).status()).toBe(401);
  expect((await sql.query('SELECT status FROM momo_charge WHERE id = $1', [orphan])).rows[0].status).toBe('pending');
  expect((await hook(KEY)).status()).toBe(200);
  await sql.query("UPDATE momo_charge SET updated_at = now() - interval '10 minutes' WHERE id = $1", [orphan]);

  // no internet: the ID is typed in and marked as not verified
  net.cut();
  d = await toPay(t, 1);
  await d.getByRole('button', { name: 'MoMo', exact: true }).click();
  await expect(d.getByText('No internet, so no request can be sent.')).toBeVisible();
  await d.getByLabel('Transaction ID from the shop’s MoMo message').fill('0000123456');
  await d.getByRole('button', { name: 'Save as not verified' }).click();
  await expect(t.locator('.receipt')).toContainText('MoMo, not verified');
  await newSale(t);

  // 100 + 15 cash + 10 of the split
  await closeWith(t, { 'GH₵100': 1, 'GH₵20': 1, 'GH₵5': 1 });
  net.restore();
  await expect.poll(paid(sql), { timeout: 90_000 }).toEqual([
    { method: 'momo', amount: 3000, confirmed: true }, { method: 'momo', amount: 1500, confirmed: true },
    { method: 'cash', amount: 1500, confirmed: false },
    { method: 'card', amount: 2000, confirmed: false }, { method: 'cash', amount: 1000, confirmed: false },
    { method: 'momo', amount: 1500, confirmed: false },
  ]);
  expect(await flags(sql)).toEqual([]);

  await page.goto(`${APP}/office.html#momo`);
  await page.reload();
  await expect(page.getByText('GH₵45.00 arrived with no sale')).toBeVisible();
  await expect(page.getByText('ID 0000123456')).toBeVisible();
  await page.getByRole('button', { name: 'I found it' }).click();
  await expect(page.getByText('ID 0000123456')).toBeHidden();
  await page.getByRole('button', { name: 'Refunded it' }).click();
  await expect(page.getByText('Nothing to check.')).toBeVisible();
});

test('the debt book: a limit, a manager, repayments, returns, and a drawer that only holds cash', async ({ net, sql, device, page }) => {
  test.setTimeout(280_000);
  await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  await makeStaff(sql, 'Test Esi', 'manager', '2222');
  await ownerSignIn(page, '#credit');
  await page.getByRole('button', { name: 'Add customer' }).click();
  await page.getByLabel('Name').fill('Test Adjoa');
  await page.getByLabel('Phone').fill('0270000003');
  await page.getByLabel('Limit (GH₵)').fill('50');
  await page.getByLabel('Already owes you (GH₵)').fill('10');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /Test Adjoa/ })).toContainText('GH₵10.00');

  const till = await device().enrol();
  const t = till.page;
  await openShift(t);
  const onCredit = async (loaves: number) => {
    const d = await toPay(t, loaves);
    await d.getByRole('button', { name: 'Credit', exact: true }).click();
    await d.getByRole('button', { name: /Test Adjoa/ }).click();
    return d;
  };
  // 10 owed + 30 is within 50
  let d = await onCredit(2);
  await d.getByRole('button', { name: 'Put GH₵30.00 on credit' }).click();
  await expect(t.locator('.receipt')).toContainText('On credit, Test Adjoa');
  await newSale(t);
  // 40 owed + 15 is not
  d = await onCredit(1);
  await expect(d.getByText('would go GH₵5.00 over their limit')).toBeVisible();
  await d.getByRole('button', { name: 'Manager approval' }).click();
  await enterPin(t, '2222');
  await expect(t.locator('.receipt')).toContainText('On credit');
  await newSale(t);

  // pays 20 of the 55 in cash
  await t.getByRole('button', { name: 'Credit', exact: true }).click();
  await t.getByRole('button', { name: /Test Adjoa/ }).click();
  await t.getByLabel('Amount paid now (GH₵)').fill('20');
  await t.getByRole('button', { name: 'Save payment' }).click();
  await expect(t.getByRole('button', { name: /Test Adjoa/ })).toContainText('GH₵35.00');

  // brings one loaf of the first sale back: it comes off the debt, and no cash leaves
  await t.getByRole('button', { name: 'Returns' }).click();
  await t.getByRole('button', { name: /MAD-1-000001/ }).click();
  await t.getByRole('button', { name: 'One more returned Sugar bread' }).click();
  await expect(t.locator('#refund')).toHaveText('GH₵0.00');
  await expect(t.getByText('GH₵15.00 comes off what Test Adjoa owes.')).toBeVisible();
  await t.getByRole('button', { name: 'Changed mind' }).click();
  await t.getByRole('button', { name: 'Manager approval' }).click();
  await enterPin(t, '2222');
  await expect(t.locator('.receipt')).toContainText('Off the debt');
  await t.getByRole('button', { name: 'Done' }).click();

  // 100 + the 20 repaid; nothing from the credit sales
  await closeWith(t, { 'GH₵100': 1, 'GH₵20': 1 });
  await t.getByRole('button', { name: 'Close shift' }).click();
  await expect.poll(async () => (await sql.query('SELECT credit_pesewas::int AS c FROM sale_return')).rows, { timeout: 90_000 }).toEqual([{ c: 1500 }]);
  await expect.poll(async () => (await sql.query('SELECT expected_pesewas::int AS e FROM shift_close')).rows).toEqual([{ e: 12_000 }]);
  expect(await flags(sql)).toEqual([]);

  await page.reload();
  await page.getByRole('button', { name: /Test Adjoa/ }).click();
  await expect(page.locator('.money-hero .due')).toHaveText('GH₵20.00');
  await expect(page.getByText('Paid in cash')).toBeVisible();
  await expect(page.getByText('Owed before Counter')).toBeVisible();
  await page.getByRole('button', { name: 'Remind' }).click();
  await expect(page.locator('dialog')).toContainText('Your balance with us is GH₵20.00');
  await page.locator('dialog').getByRole('button', { name: 'Close' }).click();

  // the shift screen agrees with the till
  await page.getByRole('link', { name: 'Shifts' }).click();
  await expect(page.getByText('Balanced')).toBeVisible();

  await page.getByRole('link', { name: 'Today' }).click();
  await expect(page.locator('.hero .due')).toHaveText('GH₵45.00');
  await expect(page.getByText('Not known yet')).toBeVisible();
  await page.getByRole('link', { name: 'Reports' }).click();
  await expect(page.locator('.tbl')).toContainText('Test Akua');
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download CSV' }).click();
  const csv = (await (await (await download).createReadStream()).toArray()).join('');
  expect(csv.split('\r\n')[0]).toBe('Time,Receipt,Cashier,Total,Before tax,VAT,NHIL,GETFund,Discount,Cash,MoMo,Card,Credit');
  expect(csv).toContain('MAD-1-000001,"Test Akua",30.00');
});

test('a till cannot claim money it did not get', async ({ net, sql, request }) => {
  await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  const { token, tillId } = await tillLogin(request, sql, 'MAD-1');
  const send = async (receipt: string, pay: object, head: object = {}) => {
    const ops = saleOps(tillId, { receipt_no: receipt, ...head });
    Object.assign(ops.at(-1)!.data, pay);
    return (await request.post(`${API}/upload`, { headers: { authorization: `Bearer ${token}` }, data: { ops } })).json();
  };
  expect(await send('MAD-1-000001', { method: 'credit' })).toMatchObject({ status: 'rejected', reason: 'a sale on credit needs one customer' });
  expect(await send('MAD-1-000002', { method: 'credit' }, { customer_id: uuidv7() })).toMatchObject({ status: 'rejected', reason: 'unknown customer' });
  // "confirmed" from a till counts for nothing
  expect(await send('MAD-1-000003', { method: 'momo', reference: uuidv7(), confirmed: 1 })).toMatchObject({ status: 'applied' });
  expect((await sql.query('SELECT confirmed FROM payment')).rows).toEqual([{ confirmed: false }]);
  expect(await flags(sql)).toContain('MoMo not confirmed by the provider');
  // a till may record a repayment, never an opening balance, and never a limit
  const customer = uuidv7();
  const put = async (table: string, data: object, id = uuidv7()) =>
    (await request.post(`${API}/upload`, { headers: { authorization: `Bearer ${token}` }, data: { ops: [{ op: 'PUT', table, id, data }] } })).json();
  expect(await put('customer', { name: 'Test Kofi', phone: '', limit_pesewas: 1_000_000 }, customer)).toMatchObject({ status: 'applied' });
  expect((await sql.query('SELECT limit_pesewas::int AS l FROM customer')).rows).toEqual([{ l: 0 }]);
  expect(await put('debt_entry', { customer_id: customer, kind: 'opening', method: '', amount_pesewas: 100, till_id: tillId, device_time: new Date().toISOString() }))
    .toMatchObject({ status: 'rejected', reason: 'a till can only record a repayment' });
});
