// The owner adds what the shop sells, and the till sells it (approved mock-up, pos-brief/mockups/products.html).
import type { APIRequestContext, Page } from '@playwright/test';
import { uuidv7 } from 'uuidv7';
import { API, APP, SHOP, expect, makeOwner, test, totp } from './harness.ts';

async function signIn(page: Page) {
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
  await page.goto(`${APP}/office.html#products`);
  await page.getByLabel('Email').fill(owner.email);
  await page.getByLabel('Password', { exact: true }).fill(owner.password);
  await press('Sign in');
  await page.getByLabel('6-digit code').fill(totp((await page.locator('.key').innerText()).replace(/\s/g, '')));
  await press('Turn on');
  await page.getByRole('button', { name: 'I’ve saved them' }).click();
  await expect(page.getByRole('heading', { name: /^Products/ })).toBeVisible();
}
// a small green PNG
const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGOQnVeKFTEMLQkAnHtMAXR49XcAAAAASUVORK5CYII=', 'base64');
const good = (page: Page, name: string) => page.locator('.good').filter({ hasText: name });

test('a new product with a carton reaches the till, sells by barcode, and can be taken off', async ({ net, sql, device, page }) => {
  test.setTimeout(200_000);
  const till = await device().enrol();
  await signIn(page);

  await page.getByRole('button', { name: 'Add a product' }).click();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Give the product a name.')).toBeVisible();
  await page.getByLabel('Photo').setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: PHOTO });
  await expect(page.getByText('Change photo')).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Test juice');
  await page.getByLabel('Category').fill('Drinks');
  await page.getByLabel('Sold as').fill('Bottle');
  await page.getByLabel('Price (GH₵)').fill('5');
  await page.getByLabel('Barcode', { exact: true }).fill('600001');
  await page.getByRole('button', { name: /Add another size/ }).click();
  await page.getByLabel('Size name').fill('Carton');
  await page.getByLabel('Pieces in it').last().fill('12');
  await page.getByLabel('Price (GH₵)').last().fill('54');
  await page.getByLabel('Barcode', { exact: true }).last().fill('600012');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(good(page, 'Test juice')).toContainText('2 sizes');

  const tile = till.page.locator('#products').getByRole('button', { name: 'Test juice' });
  await expect(tile).toContainText('GH₵5.00');
  await expect(tile.locator('img')).toHaveJSProperty('complete', true);
  expect(await tile.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

  // kept on the till, so it shows with no internet
  await expect.poll(() => till.page.evaluate(async () => (await (await caches.open('photos')).keys()).filter(k => k.url.includes('/photos/')).length)).toBe(1);

  // a scanner types the number and presses Enter
  await till.page.getByLabel('Search products').fill('600012');
  await till.page.keyboard.press('Enter');
  await till.page.getByLabel('Search products').fill('600001');
  await till.page.keyboard.press('Enter');
  await till.page.keyboard.press('Enter'); // nothing to add
  await expect(till.page.locator('#cart li')).toHaveCount(2);
  await expect(till.page.locator('#total')).toHaveText('GH₵59.00');
  // the bottle can be changed to the carton and back
  await till.page.getByLabel('Unit for Test juice').last().selectOption({ label: 'Carton' });
  await expect(till.page.locator('#cart li')).toHaveCount(1);
  await expect(till.page.locator('#total')).toHaveText('GH₵108.00');
  await till.page.getByRole('button', { name: 'Take payment' }).click();
  await till.page.getByRole('button', { name: 'Complete sale' }).click();
  await expect(till.page.locator('.receipt')).toContainText('2 × Test juice (Carton)');
  await till.page.getByRole('button', { name: 'New sale' }).click();

  await expect.poll(async () => (await sql.query('SELECT qty, pieces, unit_price_pesewas FROM sale_line')).rows)
    .toEqual([{ qty: 2, pieces: 12, unit_price_pesewas: '5400' }]);
  expect((await sql.query('SELECT qty FROM stock_movement')).rows).toEqual([{ qty: -24 }]);
  expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([]);

  await good(page, 'Test juice').click();
  await page.getByLabel('Price (GH₵)').first().fill('6');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(tile).toContainText('GH₵6.00');
  await good(page, 'Test juice').click();
  await page.getByRole('button', { name: 'Take off tills' }).click();
  await expect(tile).toHaveCount(0);
  await expect(good(page, 'Test juice')).toContainText('Not on tills');
});

test('a spreadsheet is checked, then imported, and importing it again adds nothing', async ({ net, sql, page }) => {
  test.setTimeout(200_000);
  await signIn(page);
  const file = { name: 'shop.csv', mimeType: 'text/csv', buffer: Buffer.from('Item,Cost,Selling price,Group\nTest sardines,7,9.50,Food\nTest matches,1,,Care\nSugar bread,10,15,\n') };
  const upload = async () => {
    await page.getByRole('button', { name: 'Import' }).click();
    await page.getByLabel('Choose your spreadsheet').setInputFiles(file);
    await expect(page.getByLabel('What is the column Selling price?')).toHaveValue('price');
    await page.getByRole('button', { name: 'Continue' }).click();
  };
  await upload();
  await expect(page.getByText('Row 3: Test matches')).toBeVisible();
  await page.getByRole('button', { name: 'Import 1 product' }).click();
  await expect(page.getByRole('heading', { name: '1 added, 0 updated' })).toBeVisible();
  await page.getByRole('button', { name: 'See all products' }).click();
  await expect(good(page, 'Test sardines')).toContainText('GH₵9.50');
  await upload();
  await expect(page.getByRole('button', { name: 'Nothing to import' })).toBeDisabled();
});

test('another business cannot change these products, and two cannot share a barcode', async ({ sql, request }) => {
  test.setTimeout(120_000);
  const session = async (business: string) => {
    const owner = await makeOwner(business);
    const step = async (path: string, data: object) => {
      for (;;) {
        const res = await request.post(`${API}/api/auth${path}`, { data, headers: { origin: API } });
        if (res.status() !== 429) return res.json();
        await new Promise(ok => setTimeout(ok, 1000 * Number(res.headers()['x-retry-after'] ?? 10)));
      }
    };
    await step('/sign-in/email', owner);
    const { totpURI } = await step('/two-factor/enable', { password: owner.password });
    await step('/two-factor/verify-totp', { code: totp(new URL(totpURI).searchParams.get('secret')!) });
  };
  const post = (path: string, data: object) => request.post(API + path, { data, headers: { origin: API } });
  const item = (businessId: string, extra: object = {}) => ({ businessId, name: 'Test thing', category: '', taxClass: 'standard', unitName: 'Each', price: 100, barcode: '999', sizes: [], ...extra });

  await session(SHOP);
  expect((await post('/owner/products', item(SHOP))).status()).toBe(200);
  const second = await post('/owner/products', item(SHOP, { name: 'Test other' }));
  expect(second.status()).toBe(409);
  expect((await second.json()).error).toContain('barcode');
  expect((await post('/owner/products', item(SHOP, { name: 'Test bad', barcode: null, price: 1.5 }))).status()).toBe(400);
  expect((await post('/owner/products', item(SHOP, { name: 'Test bad', barcode: null, photo: 'data:image/png;base64,' + Buffer.from('<script>').toString('base64') }))).status()).toBe(400);

  const other = uuidv7();
  await sql.query("INSERT INTO business (id, name) VALUES ($1, 'Another shop')", [other]);
  await session(other);
  const theirs = '00000000-0000-4000-9000-000000000003';
  expect((await post('/owner/products', item(SHOP))).status()).toBe(403);
  expect((await post(`/owner/products/${theirs}`, item(other))).status()).toBe(404);
  expect((await post(`/owner/products/${theirs}/active`, { businessId: other, active: false })).status()).toBe(404);
  expect((await sql.query('SELECT active, price_pesewas FROM product WHERE id = $1', [theirs])).rows).toEqual([{ active: true, price_pesewas: '1500' }]);
});
