// The sell screen, driven as a cashier would (approved mock-up, pos-brief/mockups/app.html).
import { PRODUCT, expect, expectExactly, numbers, saleOps, test, tillLogin } from './harness.ts';

test('cash is taken, change is given, and the receipt says so', async ({ net, sql, device }) => {
  const till = await device().enrol();
  const { page } = till;
  net.cut();
  const tile = page.locator('#products').getByRole('button', { name: 'Sugar bread' });
  await tile.click();
  await tile.click();
  await page.getByRole('button', { name: 'Take payment' }).click();

  const cash = page.getByLabel('Cash received');
  await cash.fill('20');
  await expect(page.getByText('Still to pay')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Complete sale' })).toBeDisabled();
  await cash.fill('50');
  await expect(page.locator('.change')).toContainText('GH₵20.00');
  await page.getByRole('button', { name: 'Complete sale' }).click();

  const receipt = page.locator('.receipt');
  for (const text of ['Sample Mini Mart', 'Madina', 'MAD-1-000001', '2 × Sugar bread', 'NHIL 2.5%', 'VAT 15%', 'Cash', 'GH₵50.00', 'Change', 'GH₵20.00'])
    await expect(receipt).toContainText(text);

  // the message is handed to WhatsApp for the cashier to choose who gets it; nothing is sent here
  await page.evaluate(() => { window.open = url => { (window as unknown as { shared: string }).shared = String(url); return null; }; });
  await page.getByRole('button', { name: 'WhatsApp' }).click();
  const shared = new URL(await page.evaluate(() => (window as unknown as { shared: string }).shared));
  expect(shared.origin + shared.pathname).toBe('https://wa.me/');
  for (const text of ['Sample Mini Mart, Madina', 'MAD-1-000001', '2 × Sugar bread  GH₵30.00', 'VAT 15%', 'Total  GH₵30.00', 'Change  GH₵20.00'])
    expect(shared.searchParams.get('text')).toContain(text);

  await page.getByRole('button', { name: 'New sale' }).click();
  await expect(page.locator('#cart li')).toHaveCount(0);

  net.restore();
  await expectExactly(sql, numbers('MAD-1', 1, 1));
  expect((await sql.query('SELECT method, amount_pesewas FROM payment')).rows).toEqual([{ method: 'cash', amount_pesewas: '5000' }]);
});

test('products are found by name or category, and a held sale survives a restart', async ({ net, sql, device }) => {
  const till = await device().enrol();
  const { page } = till;
  const tiles = page.locator('#products button');
  await page.getByRole('button', { name: 'Drinks', exact: true }).click();
  await expect(tiles).toHaveCount(1);
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await page.getByLabel('Search products').fill('spagh');
  await expect(tiles).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('#cart li')).toContainText('Spaghetti 500g');
  await expect(tiles).toHaveCount(6); // the search clears for the next item

  await page.getByRole('button', { name: 'Hold sale' }).click();
  await expect(page.locator('#cart li')).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Resume held sale' }).click();
  await expect(page.locator('#cart li')).toContainText('Spaghetti 500g');

  // keyboard only: F8 takes payment, Enter completes with the exact amount
  await page.keyboard.press('F8');
  await page.keyboard.press('Enter');
  await expect(page.locator('.receipt')).toContainText('MAD-1-000001');
  await page.keyboard.press('Enter');
  await expect(page.locator('dialog')).toHaveCount(0);
});

test('the server refuses a sale whose cash does not cover it', async ({ net, sql, request }) => {
  const { token, tillId } = await tillLogin(request, sql, 'MAD-1');
  const items = [{ product_id: PRODUCT(3), qty: 1, unit_price_pesewas: 1500, tax_class: 'standard' as const }];
  const send = async (change: (ops: ReturnType<typeof saleOps>) => ReturnType<typeof saleOps>) => (await request.post('http://127.0.0.1:56060/upload',
    { headers: { authorization: `Bearer ${token}` }, data: { ops: change(saleOps(tillId, {}, items)) } })).json();
  const pay = (data: object) => (ops: ReturnType<typeof saleOps>) => { Object.assign(ops.at(-1)!.data, data); return ops; };

  expect(await send(pay({ amount_pesewas: 1499 }))).toMatchObject({ status: 'rejected', reason: 'payment does not cover the sale' });
  expect(await send(pay({ amount_pesewas: -1 }))).toMatchObject({ status: 'rejected' });
  expect(await send(pay({ method: 'momo' }))).toMatchObject({ status: 'rejected', reason: 'only cash can be taken so far' });
  expect(await send(ops => ops.slice(0, -1))).toMatchObject({ status: 'rejected', reason: 'payment does not cover the sale' });
  expect((await sql.query('SELECT 1 FROM sale UNION ALL SELECT 1 FROM payment')).rowCount).toBe(0);
});
