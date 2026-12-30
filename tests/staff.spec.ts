// Staff, PINs and the cash drawer (approved mock-up, pos-brief/mockups/shifts.html).
import type { Page } from '@playwright/test';
import { uuidv7 } from 'uuidv7';
import { API, PRODUCT, expect, makeStaff, ownerSignIn, saleOps, test, tillLogin } from './harness.ts';

const enterPin = async (page: Page, pin: string) => { for (const k of pin) await page.getByRole('button', { name: k, exact: true }).click(); };
async function signInAt(page: Page, name: string, pin: string) {
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await enterPin(page, pin);
}
async function openShift(page: Page, float: string) {
  await page.getByLabel('Money in the drawer (GH₵)').fill(float);
  await page.getByRole('button', { name: 'Open shift' }).click();
}

test('a day at the till, offline: sign in, sell with an approved discount, take cash out, count and close', async ({ net, sql, device, page }) => {
  test.setTimeout(200_000);
  const till = await device().enrol();
  await ownerSignIn(page, '#staff');
  for (const [name, job, pin] of [['Test Akua', 'cashier', '1111'], ['Test Esi', 'manager', '2222']] as const) {
    await page.getByRole('button', { name: 'Add a person' }).click();
    await page.getByLabel('Name').fill(name);
    await page.getByLabel('Job').selectOption(job);
    await page.getByLabel('4-digit PIN').fill(pin);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('.person').filter({ hasText: name })).toBeVisible();
  }
  // the PIN itself is kept nowhere
  expect((await sql.query("SELECT pin_hash FROM staff WHERE pin_hash NOT LIKE 'pbkdf2$%'")).rowCount).toBe(0);

  const t = till.page;
  await expect(t.getByRole('heading', { name: 'Who’s selling?' })).toBeVisible();
  net.cut();
  await t.getByRole('button', { name: /^Test Akua/ }).click();
  await enterPin(t, '9999');
  await expect(t.getByText('Wrong PIN. 4 tries left.')).toBeVisible();
  await enterPin(t, '1111');
  await openShift(t, '200');

  await t.locator('#products').getByRole('button', { name: 'Sugar bread' }).click();
  await t.locator('#products').getByRole('button', { name: 'Sugar bread' }).click();
  await t.getByRole('button', { name: 'Discount' }).click();
  await enterPin(t, '2222');
  await expect(t.locator('#total')).toHaveText('GH₵28.50');
  // adding an item takes the approval away
  await t.locator('#products').getByRole('button', { name: 'Sugar bread' }).click();
  await expect(t.locator('#total')).toHaveText('GH₵45.00');
  await t.getByRole('button', { name: 'Discount' }).click();
  await enterPin(t, '2222');
  await expect(t.locator('#total')).toHaveText('GH₵42.75');
  await t.getByRole('button', { name: 'Take payment' }).click();
  await t.getByRole('button', { name: 'Complete sale' }).click();
  await expect(t.locator('.receipt')).toContainText('Served by Test Akua');
  await expect(t.locator('.receipt')).toContainText('Discount');
  await t.getByRole('button', { name: 'New sale' }).click();

  await t.getByRole('button', { name: 'Drawer' }).click();
  await t.getByRole('button', { name: 'Record' }).click();
  await expect(t.getByText('Enter the amount and what it is for.')).toBeVisible();
  await t.getByLabel('Amount (GH₵)').fill('80');
  await t.getByLabel('What for?').fill('Delivery');
  await t.getByRole('button', { name: 'Record' }).click();

  await expect(t.locator('dialog')).toHaveCount(0); // closed once the record is saved
  // the screen is locked and asks again after a reload, and the shift is still there
  await t.reload();
  await signInAt(t, 'Test Akua', '1111');
  await t.getByRole('button', { name: 'Close', exact: true }).click();
  // 200 + 42.75 - 80 = 162.75 should be there; 160 is counted
  await expect(t.getByText('162.75')).toHaveCount(0);
  await t.getByLabel('Number of GH₵100').fill('1');
  await t.getByLabel('Number of GH₵20', { exact: true }).fill('3');
  await t.getByRole('button', { name: 'Submit count' }).click();
  await expect(t.getByText('The drawer is GH₵2.75 short.')).toBeVisible();
  await t.getByRole('button', { name: 'Close shift' }).click();
  await expect(t.getByText('Say what you think happened.')).toBeVisible();
  await t.getByLabel('What happened?').fill('Wrong change');
  await t.getByRole('button', { name: 'Close shift' }).click();
  await t.getByRole('button', { name: 'Done' }).click();
  await expect(t.getByRole('heading', { name: 'Who’s selling?' })).toBeVisible();

  net.restore();
  await expect.poll(async () => (await sql.query(
    `SELECT s.float_pesewas::int AS float, c.counted_pesewas::int AS counted, c.expected_pesewas::int AS expected, c.note FROM shift s JOIN shift_close c ON c.shift_id = s.id`)).rows)
    .toEqual([{ float: 20000, counted: 16000, expected: 16275, note: 'Wrong change' }]);
  expect((await sql.query(`SELECT s.discount_pesewas::int AS off, a.name AS by, w.name AS served FROM sale s
    JOIN staff a ON a.id = s.approved_by JOIN staff w ON w.id = s.staff_id`)).rows).toEqual([{ off: 225, by: 'Test Esi', served: 'Test Akua' }]);
  expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([]);
  expect((await sql.query('SELECT count(*)::int AS n FROM rejected_write')).rows).toEqual([{ n: 0 }]);

  await page.getByRole('link', { name: 'Shifts' }).click();
  await expect(page.locator('.shift-row')).toContainText('GH₵2.75 short');
  await expect(page.locator('.shift-row')).toContainText('Wrong change');
  await page.getByRole('link', { name: 'Activity' }).click();
  for (const line of ['Test Esi approved 5% off for Test Akua', 'Test Akua took out GH₵80.00 (Delivery)']) await expect(page.locator('.feed')).toContainText(line);
});

test('five wrong PINs lock a person until a manager unlocks, and one drawer has one cashier', async ({ net, sql, device }) => {
  test.setTimeout(200_000);
  await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  await makeStaff(sql, 'Test Kofi', 'cashier', '3333');
  await makeStaff(sql, 'Test Esi', 'manager', '2222');
  const till = await device().enrol();
  const t = till.page;

  await t.getByRole('button', { name: /^Test Kofi/ }).click();
  for (let i = 0; i < 5; i++) await enterPin(t, '0000');
  await expect(t.getByText('Too many wrong PINs.')).toBeVisible();
  await t.reload(); // a reload does not lift the lock
  await t.getByRole('button', { name: /^Test Kofi/ }).click();
  await expect(t.getByRole('button', { name: '1', exact: true })).toBeDisabled();
  await t.getByRole('button', { name: 'Manager unlock' }).click();
  await enterPin(t, '2222');
  await enterPin(t, '3333');
  await openShift(t, '50');

  await t.getByRole('button', { name: 'Lock the till' }).click();
  await signInAt(t, 'Test Akua', '1111');
  await expect(t.getByText('Test Kofi’s shift is open on this till.')).toBeVisible();
  await expect(t.locator('#products')).toHaveCount(0);
  await t.getByRole('button', { name: 'Back' }).click();

  await signInAt(t, 'Test Esi', '2222');
  await t.getByRole('button', { name: 'Close Test Kofi’s shift' }).click();
  await t.getByLabel('Number of GH₵50', { exact: true }).fill('1');
  await t.getByRole('button', { name: 'Submit count' }).click();
  await expect(t.getByText('The drawer balances.')).toBeVisible();
  await t.getByRole('button', { name: 'Close shift' }).click();
  await t.getByRole('button', { name: 'Done' }).click();
  await expect.poll(async () => (await sql.query(`SELECT k.name AS cashier, e.name AS closer FROM shift_close c JOIN shift s ON s.id = c.shift_id
    JOIN staff k ON k.id = s.staff_id JOIN staff e ON e.id = c.closed_by`)).rows).toEqual([{ cashier: 'Test Kofi', closer: 'Test Esi' }]);
  await expect.poll(async () => (await sql.query('SELECT kind FROM till_event ORDER BY device_time')).rows.map(r => r.kind)).toEqual(['pin_locked', 'pin_unlocked']);
});

test('the server flags a discount no manager approved, and keeps drawer records only once', async ({ sql, request }) => {
  const akua = await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  const a = await tillLogin(request, sql, 'MAD-1');
  const send = async (ops: object[]) => (await request.post(`${API}/upload`, { headers: { authorization: `Bearer ${a.token}` }, data: { ops } })).json();

  const shiftId = uuidv7();
  const open = [{ op: 'PUT', table: 'shift', id: shiftId, data: { till_id: a.tillId, staff_id: akua, float_pesewas: 100, device_time: '2026-12-29T08:00:00.000Z' } }];
  expect(await send(open)).toEqual({ status: 'applied' });
  expect(await send(open)).toEqual({ status: 'duplicate' });
  expect((await send([{ ...open[0]!, id: uuidv7(), data: { ...open[0]!.data, till_id: '00000000-0000-4000-8000-0000000000a2' } }])).status).toBe('rejected');
  expect((await send([{ ...open[0]!, op: 'PATCH' }])).status).toBe('rejected');

  const ops = saleOps(a.tillId, {}, [{ product_id: PRODUCT(3), qty: 2, unit_price_pesewas: 1500, tax_class: 'standard', discount: { percent_bps: 500 } }]);
  Object.assign(ops[0]!.data, { staff_id: akua, shift_id: shiftId, approved_by: akua });
  expect(await send(ops)).toEqual({ status: 'applied' });
  expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([{ reason: 'discount without a manager’s approval' }]);
});
