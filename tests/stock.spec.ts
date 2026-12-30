// Returns and stock (approved mock-up, pos-brief/mockups/stock.html).
import type { Page } from '@playwright/test';
import { uuidv7 } from 'uuidv7';
import { API, PRODUCT, expect, makeStaff, ownerSignIn, saleOps, test, tillLogin } from './harness.ts';

const enterPin = async (page: Page, pin: string) => { for (const k of pin) await page.getByRole('button', { name: k, exact: true }).click(); };
async function signInAt(page: Page, name: string, pin: string) {
  await page.getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await enterPin(page, pin);
}
const bread = (sql: import('pg').Client) => async () => (await sql.query('SELECT coalesce(sum(qty), 0)::int AS n FROM stock_movement WHERE product_id = $1', [PRODUCT(3)])).rows[0].n;

test('a return made offline: chosen, approved, out of the drawer, and back on the shelf unless damaged', async ({ net, sql, device }) => {
  test.setTimeout(200_000);
  await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  await makeStaff(sql, 'Test Esi', 'manager', '2222');
  const till = await device().enrol();
  const t = till.page;
  net.cut();
  await signInAt(t, 'Test Akua', '1111');
  await t.getByLabel('Money in the drawer (GH₵)').fill('100');
  await t.getByRole('button', { name: 'Open shift' }).click();
  await till.tapSale(t, 'Sugar bread', 'Sugar bread', 'Sugar bread');

  const takeBack = async (where: string) => {
    await t.getByRole('button', { name: 'Returns' }).click();
    await t.getByRole('button', { name: /MAD-1-000001/ }).click();
    await t.getByRole('button', { name: 'One more returned Sugar bread' }).click();
    await expect(t.locator('#refund')).toHaveText('GH₵15.00');
    await expect(t.getByRole('button', { name: 'Manager approval' })).toBeDisabled();
    await t.getByRole('button', { name: 'Changed mind' }).click();
    if (where === 'damaged') await t.getByRole('button', { name: 'Damaged, don’t sell' }).click();
    await t.getByRole('button', { name: 'Manager approval' }).click();
    await enterPin(t, '2222');
    await expect(t.locator('.receipt')).toContainText('Approved by Test Esi');
  };
  await takeBack('shelf');
  await expect(t.locator('.receipt')).toContainText('MAD-1-R000001');
  await t.getByRole('button', { name: 'Done' }).click();
  await t.getByRole('button', { name: 'Sell' }).click();
  await takeBack('damaged');
  await expect(t.locator('.receipt')).toContainText('MAD-1-R000002');
  await t.getByRole('button', { name: 'Done' }).click();
  // only one of the three is left to bring back
  await t.getByRole('button', { name: /MAD-1-000001/ }).click();
  await expect(t.getByText('2 already returned')).toBeVisible();

  // 100 + 45 - 15 - 15
  await t.getByRole('button', { name: 'Close', exact: true }).click();
  await t.getByLabel('Number of GH₵100').fill('1');
  await t.getByLabel('Number of GH₵10', { exact: true }).fill('1');
  await t.getByLabel('Number of GH₵5', { exact: true }).fill('1');
  await t.getByRole('button', { name: 'Submit count' }).click();
  await expect(t.getByText('The drawer balances.')).toBeVisible();

  net.restore();
  await expect.poll(async () => (await sql.query('SELECT return_no, refund_pesewas::int AS refund FROM sale_return ORDER BY return_no')).rows)
    .toEqual([{ return_no: 'MAD-1-R000001', refund: 1500 }, { return_no: 'MAD-1-R000002', refund: 1500 }]);
  expect(await bread(sql)()).toBe(-2); // three sold, one back on the shelf
  expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([]);
  expect((await sql.query('SELECT count(*)::int AS n FROM rejected_write')).rows).toEqual([{ n: 0 }]);
});

test('the stock keeper receives, writes off and counts; the owner checks the count', async ({ net, sql, device, page }) => {
  test.setTimeout(240_000);
  await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  await makeStaff(sql, 'Test Yaw', 'stock_keeper', '4444');
  const till = await device().enrol();
  const t = till.page;
  net.cut();
  await signInAt(t, 'Test Yaw', '4444');
  await expect(t.getByRole('heading', { name: 'Stock', exact: true })).toBeVisible();
  await expect(t.locator('#products')).toHaveCount(0); // a stock keeper does not sell

  await t.getByRole('button', { name: 'Receive', exact: true }).click();
  await t.getByLabel('Scan or search a product').fill('sugar');
  await t.getByLabel('Scan or search a product').press('Enter');
  await t.getByLabel('How many of Sugar bread', { exact: true }).fill('20');
  await t.getByRole('button', { name: 'Add to stock' }).click();
  await t.getByRole('button', { name: 'Done' }).click();

  await t.getByRole('button', { name: 'Write off', exact: true }).first().click();
  await t.getByLabel('Product').selectOption({ label: 'Sugar bread' });
  await t.getByLabel('How many units?').fill('3');
  await t.getByRole('button', { name: 'Expired' }).click();
  await t.locator('form').getByRole('button', { name: 'Write off' }).click();
  await t.getByRole('button', { name: 'Done' }).click();

  await t.getByRole('button', { name: 'Count', exact: true }).click();
  await t.getByLabel('Sugar bread counted', { exact: true }).fill('15');
  await t.getByRole('button', { name: /^Send count, 1 of/ }).click();
  await t.getByRole('button', { name: 'Done' }).click();

  net.restore();
  await expect.poll(bread(sql), { timeout: 60_000 }).toBe(17); // the count changes nothing yet
  await expect.poll(async () => (await sql.query("SELECT count(*)::int AS n FROM stock_doc WHERE kind = 'count'")).rows[0].n).toBe(1);

  await ownerSignIn(page, '#stock');
  await page.getByRole('link', { name: /Test Yaw sent a count/ }).click();
  await expect(page.getByText('Should be 17 · counted 15')).toBeVisible();
  await page.getByRole('button', { name: 'Correct the stock' }).click();
  await expect.poll(bread(sql)).toBe(15);
  await expect(page.getByRole('link', { name: /sent a count/ })).toHaveCount(0);

  await page.getByRole('link', { name: /Sugar bread/ }).click();
  await expect(page.getByRole('heading', { name: '15 on the shelf' })).toBeVisible();
  for (const line of ['Delivery received', 'Written off', 'Count corrected']) await expect(page.locator('.feed')).toContainText(line);
  await page.getByLabel('Warn me at').fill('20');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Save' })).toBeDisabled();
  await page.getByRole('button', { name: 'Adjust' }).click();
  await page.getByLabel('How many?').fill('1');
  await page.getByLabel('Why?').fill('Found damaged');
  await page.locator('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: '14 on the shelf' })).toBeVisible();

  // the till hears of it, and warns
  await t.getByRole('button', { name: 'Stock', exact: true }).click();
  await expect(t.locator('.sitem').filter({ hasText: 'Sugar bread' })).toContainText('14 left', { timeout: 60_000 });

  await page.getByRole('link', { name: 'All stock' }).click();
  await page.getByRole('link', { name: 'Receive' }).click();
  await page.getByLabel('Scan or search a product').fill('sugar');
  await page.getByLabel('Scan or search a product').press('Enter');
  await page.getByLabel(/^Cost per/).fill('120');
  await page.getByRole('button', { name: 'Add to stock' }).click();
  await expect.poll(bread(sql)).toBe(15);
  expect((await sql.query('SELECT cost_pesewas::int AS cost FROM stock_doc_line WHERE cost_pesewas IS NOT NULL')).rows).toEqual([{ cost: 12000 }]);

  await page.getByRole('link', { name: 'Activity' }).click();
  for (const line of ['Test Yaw received a delivery, 20 items', 'Test Yaw wrote off 3 (Sugar bread, expired)', 'Test Yaw sent a count']) await expect(page.locator('.feed')).toContainText(line);
});

test('the server refuses goods coming back twice or for the wrong amount, flags no approval, and keeps each once', async ({ sql, request }) => {
  await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  const a = await tillLogin(request, sql, 'MAD-1');
  const send = async (ops: object[]) => (await request.post(`${API}/upload`, { headers: { authorization: `Bearer ${a.token}` }, data: { ops } })).json();
  const sale = saleOps(a.tillId); // two loaves at 15.00
  await send(sale);
  const line = sale[1]!;
  const back = (n: number, qty: number, amounts: object) => {
    const id = uuidv7();
    return [
      { op: 'PUT', table: 'sale_return', id, data: { till_id: a.tillId, sale_id: sale[0]!.id, return_no: `MAD-1-R00000${n}`, reason: 'Damaged', refund_pesewas: (amounts as any).amount_pesewas, device_time: '2026-12-29T11:00:00.000Z' } },
      { op: 'PUT', table: 'sale_return_line', id: uuidv7(), data: { return_id: id, sale_line_id: line.id, qty, restock: 1, ...amounts } },
    ];
  };
  const d = line.data as Record<string, number>;
  const all = { amount_pesewas: d.line_total_pesewas, base_pesewas: d.base_pesewas, nhil_pesewas: d.nhil_pesewas, getfund_pesewas: d.getfund_pesewas, vat_pesewas: d.vat_pesewas };
  expect((await send(back(1, 1, all))).reason).toBe('refund does not match what was sold');
  expect((await send(back(2, 3, all))).reason).toBe('more is coming back than was sold');
  const good = back(3, 2, all);
  expect(await send(good)).toEqual({ status: 'applied' });
  expect(await send(good)).toEqual({ status: 'duplicate' });
  expect((await send(back(4, 1, all))).reason).toBe('more is coming back than was sold');
  expect((await sql.query('SELECT reason FROM sale_flag')).rows.map(r => r.reason)).toContain('return without a manager’s approval');
  expect(await bread(sql)()).toBe(0);
});
