// The server checks a till's figures with the same rules as the till (plan, section 5).
import type { APIRequestContext } from '@playwright/test';
import type { Client } from 'pg';
import { PRODUCT, expect, saleOps, test, tillLogin } from './harness.ts';

async function send(request: APIRequestContext, sql: Client, make: (tillId: string) => ReturnType<typeof saleOps>) {
  const { token, tillId } = await tillLogin(request, sql, 'MAD-1');
  const ops = make(tillId);
  const post = () => request.post('http://127.0.0.1:56060/upload', { headers: { authorization: `Bearer ${token}` }, data: { ops } }).then(r => r.json());
  return { result: await post(), again: post };
}

test('a till records the tax on a sale made offline, and the server keeps it', async ({ net, sql, device }) => {
  const till = await device().enrol();
  net.cut();
  await till.tapSale(till.page, 'Perfume rice 5kg', 'Bottled water');
  net.restore();
  await expect(till.page.locator('#sync')).toHaveText('Synced');
  // this runs after hundreds of sales have been made and cleared: a new till must still start at 1
  expect(await till.receipts()).toEqual(['MAD-1-000001']);
  // rice is standard rated and tax inclusive; the sample data marks water exempt
  await expect.poll(async () => (await sql.query('SELECT total_pesewas, base_pesewas, nhil_pesewas, getfund_pesewas, vat_pesewas FROM sale')).rows)
    .toEqual([{ total_pesewas: '11800', base_pesewas: '9882', nhil_pesewas: '240', getfund_pesewas: '240', vat_pesewas: '1438' }]);
  expect((await sql.query('SELECT line_no, tax_class, vat_pesewas FROM sale_line ORDER BY line_no')).rows)
    .toEqual([{ line_no: 1, tax_class: 'standard', vat_pesewas: '1438' }, { line_no: 2, tax_class: 'exempt', vat_pesewas: '0' }]);
  expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([]);
});

test('figures that do not add up are refused', async ({ sql, request }) => {
  const { result } = await send(request, sql, till => {
    const ops = saleOps(till);
    Object.assign(ops[0]!.data, { vat_pesewas: 0, base_pesewas: 3000 });
    return ops;
  });
  expect(result).toMatchObject({ status: 'rejected' });
  expect(result.reason).toContain('base_pesewas');
  expect((await sql.query('SELECT 1 FROM sale')).rowCount).toBe(0);
});

test('a sale at an old price is kept, and flagged once', async ({ sql, request }) => {
  const { result, again } = await send(request, sql, till => saleOps(till, {}, [{ product_id: PRODUCT(3), qty: 2, unit_price_pesewas: 1400, tax_class: 'standard' }]));
  expect(result.status).toBe('applied');
  expect((await again()).status).toBe('duplicate');
  expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([{ reason: 'line 1: price differs from the catalogue' }]);
});

test('a sale marked exempt when the product is not is kept, and flagged', async ({ sql, request }) => {
  const { result } = await send(request, sql, till => saleOps(till, {}, [{ product_id: PRODUCT(3), qty: 1, unit_price_pesewas: 1500, tax_class: 'exempt' }]));
  expect(result.status).toBe('applied');
  expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([{ reason: 'line 1: tax class differs from the catalogue' }]);
});

test('a till that had not yet heard of a new rate is not refused, but is flagged', async ({ sql, request }) => {
  await sql.query("INSERT INTO tax_rate (id, tax_class, code, bps, starts_on) VALUES (gen_random_uuid(), 'standard', 'VAT', 1750, '2026-02-01')");
  try {
    const { result } = await send(request, sql, till => saleOps(till));
    expect(result.status).toBe('applied');
    expect((await sql.query('SELECT reason FROM sale_flag')).rows).toEqual([{ reason: 'taxed at an earlier rate' }]);
  } finally {
    await sql.query("DELETE FROM tax_rate WHERE bps = 1750");
  }
});
