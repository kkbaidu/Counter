import { execFileSync } from 'node:child_process';
import { uuidv7 } from 'uuidv7';
import { PRODUCT, expect, expectExactly, numbers, test } from './harness.ts';

test('sales made offline arrive exactly once after reconnecting', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.cut();
  await expect(till.page.locator('#sync')).toContainText('Offline');
  await till.tapSale(till.page, 'Sugar bread', 'Cooking oil 1L');
  await till.tapSale(till.page, 'Perfume rice 5kg');
  await till.tapSale(till.page, 'Bath soap', 'Bath soap', 'Bottled water');
  await expect(till.page.locator('#sync')).toHaveText('Offline. 3 sale(s) waiting.');
  expect((await sql.query('SELECT count(*) FROM sale')).rows[0].count).toBe('0');

  net.restore();
  await expect(till.page.locator('#sync')).toHaveText('Synced');
  await expectExactly(sql, numbers('MAD-1', 1, 3));
  expect(await till.receipts()).toEqual(numbers('MAD-1', 1, 3));
});

test('queued sales survive a tab close and a browser restart while still offline', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.cut();
  await till.tapSale();
  await till.page.close();
  till.page = await till.newTab(); // the app itself must open with no network
  await till.tapSale();
  await till.close();
  await till.open();
  await expect(till.page.locator('#sync')).toHaveText('Offline. 2 sale(s) waiting.');
  await till.tapSale();

  net.restore();
  await expect(till.page.locator('#sync')).toHaveText('Synced');
  await expectExactly(sql, numbers('MAD-1', 1, 3));
});

test('a sale survives the browser being killed the moment it is completed', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.cut();
  for (let i = 0; i < 3; i++) {
    await till.tapSale();
    await till.kill();
    await till.open();
  }
  expect(await till.receipts()).toEqual(numbers('MAD-1', 1, 3));
  net.restore();
  await expectExactly(sql, numbers('MAD-1', 1, 3));
});

test('killed in the middle of a sale: the sale is saved whole or not at all', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.cut();
  for (const delay of [20, 60, 150]) {
    void till.sell(500).catch(() => {});
    await till.page.waitForTimeout(delay);
    await till.kill();
    await till.open();
  }
  const broken = await till.page.evaluate(() => (window as any).counter.db.getAll(
    `SELECT s.id FROM sale s LEFT JOIN sale_line l ON l.sale_id = s.id GROUP BY s.id
     HAVING s.total_pesewas IS NOT COALESCE(SUM(l.line_total_pesewas), -1)`));
  expect(broken).toEqual([]);
  const saved = await till.receipts();
  expect(saved.length).toBeGreaterThan(0);
  expect(saved).toEqual(numbers('MAD-1', 1, saved.length)); // no gaps, no repeats
  net.restore();
  await expectExactly(sql, saved);
});

test('lost replies make the till upload again, and nothing is counted twice', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.state.loseReplies = 4;
  await till.sell(5);
  await expectExactly(sql, numbers('MAD-1', 1, 5));
  await expect.poll(() => till.waiting()).toBe(0);
  expect(net.state.lost).toBe(4);
  expect(net.state.uploads).toBeGreaterThanOrEqual(9);
});

test('browser killed after the server saved the sale but before the till heard', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.state.loseReplies = 1000;
  await till.sell(1);
  await expect.poll(() => net.state.lost).toBeGreaterThan(0);
  await expectExactly(sql, numbers('MAD-1', 1, 1));
  await till.kill();
  net.state.loseReplies = 0;
  await till.open();
  await expect.poll(() => till.waiting()).toBe(0);
  await expectExactly(sql, numbers('MAD-1', 1, 1));
});

test('the same upload sent 20 times at once is applied once', async ({ net, sql, request }) => {
  const { token, tillId } = await (await request.get('http://127.0.0.1:56061/dev/token?till=MAD-1')).json();
  const id = uuidv7();
  const ops = [
    { op: 'PUT', table: 'sale', id, data: { till_id: tillId, receipt_no: 'MAD-1-000001', total_pesewas: 3000, device_time: new Date().toISOString() } },
    { op: 'PUT', table: 'sale_line', id: uuidv7(), data: { sale_id: id, product_id: PRODUCT(3), name: 'Sugar bread', qty: 2, unit_price_pesewas: 1500, line_total_pesewas: 3000 } },
  ];
  const post = (body: unknown) => request.post('http://127.0.0.1:56061/upload', { headers: { authorization: `Bearer ${token}` }, data: body as any }).then(r => r.json());
  const results = await Promise.all(Array.from({ length: 20 }, () => post({ ops })));
  expect(results.map(r => r.status).sort()).toEqual(['applied', ...Array(19).fill('duplicate')]);
  await expectExactly(sql, ['MAD-1-000001']);

  // the same id with different contents is not a duplicate: it is kept for a manager
  const changed = structuredClone(ops);
  changed[0]!.data.total_pesewas = 1500;
  Object.assign(changed[1]!.data, { qty: 1, line_total_pesewas: 1500 });
  expect((await post({ ops: changed })).status).toBe('rejected');
  expect((await sql.query('SELECT total_pesewas FROM sale')).rows).toEqual([{ total_pesewas: '3000' }]);
  await expect(sql.query('UPDATE sale SET total_pesewas = 0')).rejects.toThrow('append-only');
});

test('two tills sell offline and reconnect at the same moment', async ({ net, sql, device }) => {
  const one = await device('MAD-1').enrol();
  const two = await device('MAD-2').enrol();
  net.cut();
  await Promise.all([one.sell(25), two.sell(25)]);
  net.restore();
  const all = [...numbers('MAD-1', 1, 25), ...numbers('MAD-2', 1, 25)];
  await expectExactly(sql, all);
  expect((await sql.query('SELECT sum(qty) FROM stock_movement WHERE product_id=$1', [PRODUCT(3)])).rows[0].sum).toBe('-100');
  // each till ends up seeing the other's sales
  for (const till of [one, two]) await expect.poll(() => till.receipts()).toEqual(all);
});

test('two tabs of one till, then one tab closes', async ({ net, sql, device }) => {
  const till = await device().enrol();
  const second = await till.newTab();
  net.cut();
  await Promise.all([till.sell(20, till.page), till.sell(20, second)]);
  await till.page.close(); // the tab that started syncing goes away
  await till.sell(5, second);
  net.restore();
  await expectExactly(sql, numbers('MAD-1', 1, 45));
  await expect.poll(() => till.waiting(second)).toBe(0);
});

test('a refused sale is kept for a manager and does not block the ones behind it', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.cut();
  await till.sell(1);
  await till.page.evaluate(() => (window as any).counter.completeSale(
    [{ product_id: '00000000-0000-4000-9000-999999999999', name: 'Not in the catalogue', qty: 1, unit_price_pesewas: 100 }]));
  await till.sell(1);
  net.restore();
  await expect(till.page.locator('#sync')).toContainText('Problem: 1 sale(s) refused');
  await expect(till.page.locator('#problems')).toContainText('MAD-1-000002: unknown product');
  expect(await till.waiting()).toBe(0);
  expect((await sql.query('SELECT receipt_no FROM sale ORDER BY 1')).rows.map(r => r.receipt_no)).toEqual(['MAD-1-000001', 'MAD-1-000003']);
  const kept = (await sql.query('SELECT payload FROM rejected_write')).rows;
  expect(kept).toHaveLength(1);
  expect(kept[0].payload).toHaveLength(2); // the whole sale, not just the reason
  // PowerSync removes what the server did not accept: after sync the till no longer lists it as a sale
  await expect.poll(() => till.receipts()).toEqual(['MAD-1-000001', 'MAD-1-000003']);
  // and its receipt number is not handed out again
  await till.sell(1);
  await expect.poll(async () => (await till.receipts()).at(-1)).toBe('MAD-1-000004');
});

test('database outage: sales stay queued and arrive once it is back', async ({ net, sql, device }) => {
  const till = await device().enrol();
  await sql.end();
  const compose = (...args: string[]) => execFileSync('docker', ['compose', ...args], { stdio: 'ignore' });
  compose('stop', 'postgres');
  try {
    await till.sell(3);
    await till.page.waitForTimeout(4000); // several failed attempts
    expect(await till.waiting()).toBe(3);
  } finally {
    compose('start', 'postgres');
  }
  await expect.poll(() => till.waiting(), { timeout: 60_000 }).toBe(0);
  await expect(till.page.locator('#sync')).toHaveText('Synced', { timeout: 60_000 });
  const { default: pg } = await import('pg');
  const db = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'postgres', password: process.env.PG_ADMIN_PASSWORD });
  await db.connect();
  await expectExactly(db, numbers('MAD-1', 1, 3));
  await db.end();
});

test('sales still reach the server while the sync service is down', async ({ net, sql, device }) => {
  const till = await device().enrol();
  const compose = (...args: string[]) => execFileSync('docker', ['compose', ...args], { stdio: 'ignore' });
  compose('stop', 'powersync');
  try {
    await expect(till.page.locator('#sync')).toContainText('Offline');
    await till.sell(3);
    await expectExactly(sql, numbers('MAD-1', 1, 3));
  } finally {
    compose('up', '-d', '--wait', 'powersync');
  }
  await expect(till.page.locator('#sync')).toHaveText('Synced', { timeout: 60_000 });
});

test('500 sales queued offline all arrive once', async ({ net, sql, device }, info) => {
  test.setTimeout(400_000);
  const till = await device().enrol();
  net.cut();
  let started = Date.now();
  await till.sell(500);
  const selling = Date.now() - started;
  net.restore();
  started = Date.now();
  await expect.poll(async () => (await sql.query('SELECT count(*) FROM sale')).rows[0].count, { timeout: 300_000 }).toBe('500');
  const sending = Date.now() - started;
  await expectExactly(sql, numbers('MAD-1', 1, 500));
  info.annotations.push({ type: 'timing', description: `saved offline in ${selling} ms, delivered in ${sending} ms` });
  console.log(`500 sales: saved offline in ${selling} ms, delivered in ${sending} ms`);
});

