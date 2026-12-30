// What the security review found (plan section 11), kept from coming back.
import { uuidv7 } from 'uuidv7';
import { API, SHOP, expect, saleOps, test, tillId, tillLogin } from './harness.ts';

test('one MoMo payment confirms one sale, even when two arrive at the same moment', async ({ sql, request }) => {
  const till = await tillLogin(request, sql, 'MAD-1');
  const items = [{ product_id: '00000000-0000-4000-9000-000000000003', qty: 2, unit_price_pesewas: 1500, tax_class: 'standard' as const }];
  for (let round = 0; round < 5; round++) {
    const charge = uuidv7();
    await sql.query(`INSERT INTO momo_charge (id, business_id, till_id, amount_pesewas, phone, network, status) VALUES ($1,$2,$3,3000,'0240000001','mtn','paid')`, [charge, SHOP, tillId('MAD-1')]);
    const send = (n: number) => {
      const ops = saleOps(till.tillId, { receipt_no: `MAD-1-${String(round * 10 + n).padStart(6, '0')}` }, items);
      Object.assign(ops.at(-1)!.data, { method: 'momo', reference: charge });
      return request.post(`${API}/upload`, { headers: { authorization: `Bearer ${till.token}` }, data: { ops } });
    };
    await Promise.all([1, 2, 3, 4].map(send));
    expect((await sql.query('SELECT count(*)::int AS n FROM payment WHERE reference = $1 AND confirmed', [charge])).rows[0].n).toBe(1);
  }
});

test('an oversized request is turned away before it is read', async ({ request }) => {
  const res = await request.post(`${API}/till/enrol`, { headers: { 'content-type': 'application/json' }, data: JSON.stringify({ code: 'x'.repeat(5_000_000) }) });
  expect(res.status()).toBe(413);
});

test('one phone number cannot be sent request after request', async ({ sql, request }) => {
  const till = await tillLogin(request, sql, 'MAD-1');
  await sql.query(`INSERT INTO momo_charge (id, business_id, till_id, amount_pesewas, phone, network, status)
    SELECT gen_random_uuid(), $1, $2, 100, '0240000004', 'mtn', 'failed' FROM generate_series(1, 5)`, [SHOP, tillId('MAD-1')]);
  const res = await request.post(`${API}/till/momo`, { headers: { authorization: `Bearer ${till.token}` },
    data: { id: uuidv7(), amount: 100, phone: '0240000004', network: 'mtn' } });
  expect(res.status()).toBe(429);
});
