// Plan section 16: with 10,000 products, scan to line under 100 ms, search results under 150 ms, the app opens offline in under 2 s.
// The processor is slowed four times to stand in for a cheap tablet. Timed inside the page, up to the frame that shows the answer.
import type { Page } from '@playwright/test';
import { SHOP, enrolmentCode, expect, test } from './harness.ts';

const barcode = (n: number) => `603${String(n).padStart(10, '0')}`;

/** Types into the search box and times how long until the screen shows it. */
const timed = (page: Page, text: string, enter: boolean, done: string) => page.evaluate(async ({ text, enter, done }) => {
  const box = document.querySelector<HTMLInputElement>('#find')!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  const started = performance.now();
  set.call(box, text);
  box.dispatchEvent(new Event('input', { bubbles: true }));
  if (enter) box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  const there = new Function(`return ${done}`) as () => boolean;
  while (!there()) await new Promise(requestAnimationFrame);
  await new Promise(r => requestAnimationFrame(() => setTimeout(r)));
  return performance.now() - started;
}, { text, enter, done });

test('10,000 products: scan, search and offline start are quick enough', async ({ net, sql, device }) => {
  test.skip(!!process.env.CI, 'shared CI machines are too uneven to time');
  test.setTimeout(400_000);
  await sql.query(`INSERT INTO product (id, business_id, name, price_pesewas, tax_class, category, barcode)
    SELECT gen_random_uuid(), $1, 'Test item ' || lpad(n::text, 5, '0'), 100 + n % 900, 'standard', (ARRAY['Food','Drinks','Home','Care'])[1 + n % 4], '603' || lpad(n::text, 10, '0')
    FROM generate_series(1, 10000) n`, [SHOP]);
  try {
    const till = device();
    await till.open();
    let at = Date.now();
    await till.giveCode(await enrolmentCode(sql, 'MAD-1'));
    await expect.poll(() => till.page.evaluate(async () => (await (window as any).counter?.db.getAll('SELECT count(*) AS n FROM product'))?.[0].n ?? 0), { timeout: 300_000 }).toBeGreaterThan(10_000);
    const download = Date.now() - at;
    await till.page.evaluate(() => navigator.serviceWorker.ready);
    const cdp = await till.context.newCDPSession(till.page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    net.cut();
    at = Date.now();
    await till.page.reload();
    await till.page.locator('#products .tile').first().waitFor({ timeout: 120_000 });
    const open = Date.now() - at;
    await till.page.waitForTimeout(1500);
    const search: number[] = [], scan: number[] = [];
    for (const n of [1234, 7777, 9999]) {
      search.push(await timed(till.page, `item ${String(n).padStart(5, '0')}`, false, `document.querySelector('#products .tile')?.textContent.includes('${String(n).padStart(5, '0')}')`));
      await timed(till.page, '', false, `document.querySelectorAll('#products .tile').length > 1`);
    }
    for (const [i, n] of [42, 5000, 10_000].entries()) scan.push(await timed(till.page, barcode(n), true, `document.querySelectorAll('#cart li').length === ${i + 1}`));
    const ms = (a: number[]) => a.map(x => Math.round(x)).join(', ');
    console.log(`first download ${download} ms; offline open ${open} ms; search ${ms(search)} ms; scan ${ms(scan)} ms`);
    expect.soft(open).toBeLessThan(2000);
    expect.soft(Math.max(...search)).toBeLessThan(150);
    expect.soft(Math.max(...scan)).toBeLessThan(100);
  } finally {
    await sql.query(`DELETE FROM product WHERE business_id = $1 AND name LIKE 'Test item %'`, [SHOP]);
  }
});
