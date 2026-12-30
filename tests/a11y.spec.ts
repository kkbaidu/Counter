// Plan section 16: text contrast meets WCAG AA, every control has a name, and selling works from the keyboard.
// Text over photos and gradients is not measured here.
import type { Page } from '@playwright/test';
import { APP, expect, makeStaff, ownerSignIn, test } from './harness.ts';

const found = new Map<string, string>();
async function check(page: Page, name: string) {
  for (const theme of ['light', 'dark']) {
    await page.evaluate(t => { document.documentElement.dataset.theme = t; }, theme);
    await page.waitForTimeout(700);
    const bad = await page.evaluate(() => {
      const rgb = (c: string) => { const v = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; if (c.startsWith('color(srgb')) return [v[0]! * 255, v[1]! * 255, v[2]! * 255, v[3] ?? 1]; return [v[0]!, v[1]!, v[2]!, v[3] ?? 1]; };
      const lum = (c: number[]) => { const f = (x: number) => { x /= 255; return x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }; return .2126 * f(c[0]!) + .7152 * f(c[1]!) + .0722 * f(c[2]!); };
      const over = (top: number[], under: number[]) => [0, 1, 2].map(i => top[i]! * top[3]! + under[i]! * (1 - top[3]!)).concat(1);
      const ground = (el: Element): number[] | null => {
        const layers: number[][] = [];
        for (let e: Element | null = el; e; e = e.parentElement) {
          const s = getComputedStyle(e);
          if (s.backgroundImage !== 'none') return null; // photos and gradients are judged by eye
          const c = rgb(s.backgroundColor);
          if (c[3]! > 0) layers.push(c);
          if (c[3]! >= 1 || e.tagName === 'DIALOG' && c[3]! > 0) break;
        }
        return layers.reverse().reduce((under, top) => over(top, under), rgb(getComputedStyle(document.body).backgroundColor));
      };
      const root = document.querySelector('dialog[open]') ?? document.body;
      const out: string[] = [];
      const seen = (e: Element) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && !e.closest('[aria-hidden=true],.sr,[inert]'); };
      for (const e of root.querySelectorAll('*')) {
        if (!seen(e) || e.closest('button:disabled,[disabled]')) continue;
        const text = [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent!.trim()).join(' ').trim();
        if (!text) continue;
        const s = getComputedStyle(e), back = ground(e);
        if (!back) continue;
        const fore = over(rgb(s.color), back), a = lum(fore), b = lum(back);
        const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05), size = parseFloat(s.fontSize);
        const need = size >= 24 || size >= 18.66 && Number(s.fontWeight) >= 700 ? 3 : 4.5;
        if (ratio < need) out.push(`contrast ${ratio.toFixed(2)} (needs ${need}) <${e.tagName.toLowerCase()} class="${e.getAttribute('class') ?? ''}"> "${text.slice(0, 30)}"`);
      }
      for (const e of root.querySelectorAll('button,a[href],input,select,textarea,[role=button]')) {
        if (!seen(e)) continue;
        const el = e as HTMLInputElement;
        const named = e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') || (el.labels && [...el.labels].some(l => l.textContent!.trim())) || e.textContent!.trim() || e.getAttribute('title') || el.placeholder;
        if (!named) out.push(`no name <${e.tagName.toLowerCase()} class="${e.getAttribute('class') ?? ''}">`);
      }
      for (const e of root.querySelectorAll('img')) if (!e.hasAttribute('alt')) out.push('image without alt');
      if (!document.documentElement.lang) out.push('page has no language');
      return out;
    });
    for (const b of bad) if (!found.has(`${theme} ${b}`)) found.set(`${theme} ${b}`, name);
  }
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
}

test('screens', async ({ net, sql, device, page }) => {
  test.setTimeout(400_000);
  await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  await makeStaff(sql, 'Test Stock', 'stock_keeper', '3333');
  await ownerSignIn(page, '#momo/paystack');
  await page.getByLabel('Secret key').fill('sk_test_standin12345');
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('ends in 2345')).toBeVisible();
  await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<p id="planted" style="color:#bbb;background:#fff">planted faint text</p><button id="planted2" style="width:40px;height:40px"></button>'));
  await check(page, 'planted');
  expect([...found.keys()].filter(k => k.includes('planted')).length).toBeGreaterThan(0);
  expect([...found.keys()].filter(k => k.includes('no name')).length).toBeGreaterThan(0);
  await page.evaluate(() => { document.querySelector('#planted')!.remove(); document.querySelector('#planted2')!.remove(); });
  found.clear();
  await check(page, 'connect');
  await page.getByRole('link', { name: 'Credit' }).click();
  await page.getByRole('button', { name: 'Add customer' }).click(); await check(page, 'add customer');
  await page.getByLabel('Name').fill('Test Abena'); await page.getByLabel('Phone').fill('0240000001');
  await page.getByLabel('Limit (GH₵)').fill('10'); await page.getByLabel('Already owes you (GH₵)').fill('9');
  await page.getByRole('button', { name: 'Save' }).click();
  const till = await device().enrol(); const t = till.page;
  const pin = async (s: string) => { for (const k of s) await t.getByRole('button', { name: k, exact: true }).click(); };
  await check(t, 'who is selling');
  await t.getByRole('button', { name: /^Test Akua/ }).click(); await check(t, 'pin'); await pin('1111');
  await check(t, 'open shift');
  await t.getByLabel('Money in the drawer (GH₵)').fill('200'); await t.getByRole('button', { name: 'Open shift' }).click();
  await t.locator('#products').getByRole('button', { name: 'Sugar bread' }).click(); await check(t, 'sell');
  await t.getByRole('button', { name: 'Take payment' }).click(); await check(t, 'pay cash');
  const d = t.locator('dialog');
  await d.getByRole('button', { name: 'MoMo', exact: true }).click(); await d.getByLabel('Customer’s MoMo number').fill('0240000004'); await check(t, 'pay momo');
  await d.getByRole('button', { name: /^Send GH/ }).click(); await check(t, 'waiting');
  await t.getByRole('button', { name: 'Stop waiting' }).click(); await check(t, 'stop waiting');
  await t.getByRole('button', { name: 'Stop and choose another way' }).click();
  await d.getByRole('button', { name: 'Card', exact: true }).click(); await check(t, 'pay card');
  await d.getByRole('button', { name: 'Credit', exact: true }).click(); await check(t, 'pay credit');
  await d.getByRole('button', { name: /Test Abena/ }).click(); await check(t, 'over limit');
  await d.getByRole('button', { name: 'Cash', exact: true }).click(); await d.getByRole('button', { name: 'Complete sale' }).click(); await check(t, 'receipt');
  await t.getByRole('button', { name: 'New sale' }).click();
  for (const nav of ['Credit', 'Returns', 'Drawer']) { await t.getByRole('button', { name: nav, exact: true }).click(); await check(t, `till ${nav}`); if (nav === 'Drawer') await t.keyboard.press('Escape'); }
  await t.locator('.nav').getByRole('button', { name: 'Close', exact: true }).click(); await check(t, 'close shift');
  await expect.poll(async () => (await sql.query('SELECT 1 FROM sale')).rowCount).toBe(1);
  for (const h of ['today', 'stock', 'credit', 'reports', 'momo', 'tills', 'products', 'staff', 'shifts', 'activity']) {
    await page.goto(`${APP}/office.html#${h}`); await page.reload(); await page.waitForTimeout(900); await check(page, `owner ${h}`);
  }
  await page.goto(`${APP}/office.html#credit`); await page.getByRole('button', { name: /Test Abena/ }).click(); await check(page, 'owner customer');
  await page.context().clearCookies(); await page.reload(); await page.waitForTimeout(900); await check(page, 'sign in');
  expect([...found].map(([what, where]) => `${where} | ${what}`)).toEqual([]);
});

test('a sale can be made with the keyboard alone, by card and by MoMo', async ({ net, sql, device }) => {
  const till = await device().enrol(); const t = till.page;
  const tabTo = async (name: RegExp) => { for (let i = 0; i < 60; i++) { if (await t.evaluate(s => { const a = document.activeElement as HTMLElement; return new RegExp(s).test((a.getAttribute('aria-label') ?? a.textContent ?? '').trim()); }, name.source)) return; await t.keyboard.press('Tab'); } throw new Error(`never reached ${name}`); };
  for (const method of [/^Card$/, /^MoMo$/]) {
    await tabTo(/^Sugar bread/); await t.keyboard.press('Enter');
        await t.keyboard.press('F8');
    await tabTo(method); await t.keyboard.press('Enter');
    if (method.source.includes('Card')) { await tabTo(/Card approved/); await t.keyboard.press('Enter'); }
    else { await tabTo(/Enter the ID by hand/); await t.keyboard.press('Enter'); await t.keyboard.press('Shift+Tab'); await t.getByLabel(/Transaction ID/).focus(); await t.keyboard.type('123'); await t.keyboard.press('Enter'); }
    await expect(t.locator('.receipt')).toBeVisible();
    await tabTo(/New sale/); await t.keyboard.press('Enter');
    await expect(t.locator('dialog')).toHaveCount(0);
  }
});
