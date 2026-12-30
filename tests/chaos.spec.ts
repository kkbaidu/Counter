// Money under the same abuse as cash sales (plan section 16): killed browsers, lost replies, a week offline.
import type { Page } from '@playwright/test';
import type pg from 'pg';
import { PRODUCT, SHOP, expect, expectExactly, makeStaff, numbers, ownerSignIn, test } from './harness.ts';

const loaf = { product_id: PRODUCT(3), name: 'Sugar bread', qty: 2, unit_price_pesewas: 1500, tax_class: 'standard' };
const run = <T>(page: Page, fn: string, arg: object = {}) => page.evaluate(([fn, arg]) => (new Function('c', 'a', `return (async () => { ${fn} })()`))((window as any).counter, arg), [fn, arg] as const) as Promise<T>;
const count = async (sql: pg.Client, from: string) => Number((await sql.query(`SELECT count(*) FROM ${from}`)).rows[0].count);

test('a week of selling offline, closing and killing the browser each day, all arrives with its own dates', async ({ net, sql, device }) => {
  test.setTimeout(300_000);
  const till = await device().enrol();
  net.cut();
  const today = Date.now();
  for (let day = 7; day >= 1; day--) {
    await till.page.clock.setFixedTime(new Date(today - day * 86_400_000));
    await till.sell(3);
    if (day % 2) await till.kill(); else await till.close();
    await till.open();
  }
  expect(await till.waiting()).toBe(21);
  net.restore();
  await expectExactly(sql, numbers('MAD-1', 1, 21));
  expect(await count(sql, "(SELECT DISTINCT (device_time AT TIME ZONE 'UTC')::date FROM sale) d")).toBe(7);
  expect(await count(sql, 'sale_flag')).toBe(0);
});

test('split and credit sales, repayments and returns survive kills and lost replies, each once', async ({ net, sql, device }) => {
  test.setTimeout(300_000);
  const cashier = await makeStaff(sql, 'Test Akua', 'cashier', '1111');
  const manager = await makeStaff(sql, 'Test Esi', 'manager', '2222');
  const till = await device().enrol();
  net.cut();
  await run(till.page, 'await c.openShift(a.cashier, 10000)', { cashier });
  const shift = (await run<{ id: string }>(till.page, "return (await c.db.getAll('SELECT id FROM shift'))[0]")).id;
  const customer = await run<string>(till.page, "return c.addCustomer('Test Kofi', '0240000009')");
  const by = { staffId: cashier, shiftId: shift, approvedBy: manager };
  for (let i = 0; i < 3; i++) {
    // GH₵30: ten in cash, twenty on credit
    const sale = await run<string>(till.page, `return (await c.completeSale([a.loaf], [{ method: 'cash', amount_pesewas: 1000 }, { method: 'credit', amount_pesewas: 2000 }], { ...a.by, customerId: a.customer })).id`, { loaf, by, customer });
    await till.kill();
    await till.open();
    await run(till.page, "await c.repay(a.customer, 'cash', 500, '', a.by)", { customer, by });
    await till.kill();
    await till.open();
    await run(till.page, `const line = (await c.db.getAll('SELECT * FROM sale_line WHERE sale_id = ?', [a.sale]))[0];
      await c.completeReturn(a.sale, [{ line: { ...line, returned: 0 }, qty: 1, restock: true }], 'Changed mind', a.by)`, { sale, by });
    await till.kill();
    await till.open();
  }
  net.state.loseReplies = 6;
  net.restore();
  await expect.poll(() => till.waiting(), { timeout: 90_000 }).toBe(0);
  await expect.poll(() => count(sql, 'sale_return'), { timeout: 90_000 }).toBe(3);
  expect(net.state.lost).toBe(6);
  expect({ sales: await count(sql, 'sale'), payments: await count(sql, 'payment'), repaid: await count(sql, 'debt_entry'), customers: await count(sql, 'customer'), refused: await count(sql, 'rejected_write') })
    .toEqual({ sales: 3, payments: 6, repaid: 3, customers: 1, refused: 0 });
  expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([]);
  // 3 × 20 on credit, less 3 × 5 repaid and 3 × 15 returned
  expect((await sql.query('SELECT refund_pesewas::int AS r, credit_pesewas::int AS c FROM sale_return')).rows).toEqual(Array(3).fill({ r: 1500, c: 1500 }));
});

test('killed in the middle of split sales: each is saved with all its payments or not at all', async ({ net, sql, device }) => {
  test.setTimeout(300_000);
  const till = await device().enrol();
  net.cut();
  for (const delay of [20, 60, 150]) {
    void run(till.page, `for (let i = 0; i < 500; i++) await c.completeSale([a.loaf], [{ method: 'cash', amount_pesewas: 1000 }, { method: 'card', amount_pesewas: 2000 }])`, { loaf }).catch(() => {});
    await till.page.waitForTimeout(delay);
    await till.kill();
    await till.open();
  }
  expect(await run(till.page, `return c.db.getAll('SELECT s.id FROM sale s LEFT JOIN payment p ON p.sale_id = s.id GROUP BY s.id HAVING s.total_pesewas IS NOT coalesce(sum(p.amount_pesewas), -1)')`)).toEqual([]);
  const saved = await till.receipts();
  expect(saved.length).toBeGreaterThan(0);
  net.restore();
  await expectExactly(sql, saved);
  await expect.poll(() => count(sql, 'payment')).toBe(saved.length * 2);
});

test('when the answer to a MoMo request is lost, the till waits for that request and sends no second one', async ({ net, sql, device, page }) => {
  test.setTimeout(240_000);
  await ownerSignIn(page, '#momo/paystack');
  await page.getByLabel('Secret key').fill('sk_test_standin12345');
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.getByText('The key ends in 2345')).toBeVisible();
  const till = await device().enrol();
  const t = till.page;
  await t.locator('#products').getByRole('button', { name: 'Sugar bread' }).click();
  await t.getByRole('button', { name: 'Take payment' }).click();
  await t.getByRole('button', { name: 'MoMo', exact: true }).click();
  await t.getByLabel('Customer’s MoMo number').fill('0240000001');
  net.state.loseMomo = 1;
  await t.getByRole('button', { name: /^Send GH₵/ }).click();
  await expect(t.locator('.receipt')).toContainText('MoMo, confirmed');
  expect(net.state.lost).toBe(1);
  expect(await count(sql, `momo_charge WHERE business_id = '${SHOP}'`)).toBe(1);
  await expect.poll(async () => (await sql.query('SELECT confirmed FROM payment')).rows).toEqual([{ confirmed: true }]);
});
