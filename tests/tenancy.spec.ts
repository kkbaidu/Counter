// One business must never read or change another's data (plan, sections 11 and 16).
import pg from 'pg';
import { uuidv7 } from 'uuidv7';
import { hash, newCode, plain } from '../apps/api/src/secrets.ts';
import { API, PRODUCT, SHOP, expect, saleOps, test as base, tillLogin } from './harness.ts';

const OTHER = { business: uuidv7(), branch: uuidv7(), till: uuidv7(), product: uuidv7() };
// every table that belongs to a business
const TENANT = ['branch', 'till', 'product', 'sale', 'sale_line', 'payment', 'sale_flag', 'stock_movement', 'rejected_write',
  'product_size', 'product_photo', 'staff', 'shift', 'cash_movement', 'shift_close', 'till_event', 'sale_return', 'sale_return_line', 'stock_doc', 'stock_doc_line', 'stock_count_decision', 'membership', 'till_credential', 'enrolment_code', 'audit_event', 'customer', 'debt_entry', 'momo_charge', 'momo_decision', 'payment_account'];

const test = base.extend<{ app: pg.Client }>({
  app: async ({ sql, request }, use) => {
    await sql.query('INSERT INTO business (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [OTHER.business, 'Another shop']);
    await sql.query('INSERT INTO branch (id, business_id, code) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [OTHER.branch, OTHER.business, 'KUM']);
    await sql.query('INSERT INTO till (id, business_id, branch_id, code) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [OTHER.till, OTHER.business, OTHER.branch, 'KUM-1']);
    await sql.query('INSERT INTO product (id, business_id, name, price_pesewas) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [OTHER.product, OTHER.business, 'Their soap', 900]);
    // one real sale in the sample shop, so there is something to hide
    const { token, tillId } = await tillLogin(request, sql, 'MAD-1');
    const sent = await request.post('http://127.0.0.1:56060/upload', { headers: { authorization: `Bearer ${token}` }, data: { ops: saleOps(tillId) } });
    expect((await sent.json()).status).toBe('applied');
    const app = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'counter_app', password: process.env.PG_APP_PASSWORD });
    await app.connect();
    await use(app);
    await app.end();
  },
});

const as = (app: pg.Client, business: string) => app.query("SELECT set_config('app.business_id', $1, false)", [business]);
const count = async (app: pg.Client, table: string) => Number((await app.query(`SELECT count(*) FROM ${table}`)).rows[0].count);

test('every table with a business_id has row-level security and a policy', async ({ sql }) => {
  const rows = (await sql.query(`
    SELECT c.relname AS t, c.relrowsecurity AS on, EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS policy
    FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'business_id'
    WHERE c.relkind = 'r' AND c.relnamespace = 'public'::regnamespace ORDER BY 1`)).rows;
  expect(rows.map(r => r.t)).toEqual([...TENANT].sort());
  expect(rows.filter(r => !r.on || !r.policy)).toEqual([]);
});

test('with no business chosen the app sees nothing', async ({ app }) => {
  for (const table of ['business', ...TENANT]) expect(await count(app, table), table).toBe(0);
});

test('a business sees its own rows and nothing of another', async ({ app }) => {
  await as(app, OTHER.business);
  expect(await count(app, 'business')).toBe(1);
  expect(await count(app, 'product')).toBe(1);
  expect(await count(app, 'sale')).toBe(0);
  await as(app, SHOP);
  expect(await count(app, 'sale')).toBe(1);
  expect((await app.query('SELECT 1 FROM product WHERE id = $1', [OTHER.product])).rowCount).toBe(0);
});

test('a business cannot write into another, or point at its rows', async ({ app }) => {
  await as(app, OTHER.business);
  await expect(app.query("INSERT INTO stock_movement (business_id, product_id, qty, kind) VALUES ($1,$2,1,'count')", [SHOP, PRODUCT(1)]))
    .rejects.toThrow('row-level security');
  // its own row, but referring to the other shop's product
  await expect(app.query("INSERT INTO stock_movement (business_id, product_id, qty, kind) VALUES ($1,$2,1,'count')", [OTHER.business, PRODUCT(1)]))
    .rejects.toThrow('foreign key');
});

test('the app cannot edit or delete what was recorded', async ({ app }) => {
  await as(app, SHOP);
  for (const sql of ['UPDATE sale SET total_pesewas = 0', 'DELETE FROM sale_line', 'TRUNCATE sale CASCADE', 'UPDATE tax_rate SET bps = 0'])
    await expect(app.query(sql), sql).rejects.toThrow('permission denied');
});

test('a till of one business cannot sell another business\'s product', async ({ app, sql, request }) => {
  const code = newCode();
  await sql.query("INSERT INTO enrolment_code (code_hash, business_id, till_id, expires_at) VALUES ($1,$2,$3, now() + interval '5 minutes')",
    [hash(plain(code)), OTHER.business, OTHER.till]);
  const { credential, tillId } = await (await request.post(`${API}/till/enrol`, { data: { code } })).json();
  const { token } = await (await request.post(`${API}/till/token`, { headers: { authorization: `Device ${credential}` } })).json();
  const ops = saleOps(tillId, { receipt_no: 'KUM-1-000001' });
  const sent = await request.post('http://127.0.0.1:56060/upload', { headers: { authorization: `Bearer ${token}` }, data: { ops } });
  expect(await sent.json()).toMatchObject({ status: 'rejected', reason: 'unknown product' });
  await as(app, SHOP);
  expect(await count(app, 'rejected_write')).toBe(0);
  expect((await sql.query('SELECT business_id FROM rejected_write')).rows).toEqual([{ business_id: OTHER.business }]);
});
