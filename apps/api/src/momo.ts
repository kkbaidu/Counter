// MoMo requests through the shop's own Paystack account. A request is paid only when Paystack says so:
// its signed webhook, or a verify call. Docs: https://paystack.com/docs/api/charge/
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import type pg from 'pg';
import { momoNumber, NETWORKS } from '@counter/domain';
import { asBusiness, env } from './database.ts';
import { tillFromToken, type Pools } from './tills.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** How long a request the customer has not touched is still waited for. */
const WAIT_MS = 5 * 60_000;
/** Requests one number can be sent in ten minutes. */
const PER_PHONE = 5;

// The key that locks the shop's key is derived from the server's own secret, so .env needs nothing new.
const lockKey = () => Buffer.from(hkdfSync('sha256', env('BETTER_AUTH_SECRET'), '', 'payment keys', 32));
export function seal(text: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', lockKey(), iv);
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64');
}
function unseal(sealed: string) {
  const b = Buffer.from(sealed, 'base64'), d = createDecipheriv('aes-256-gcm', lockKey(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(-16));
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8');
}
export const secretOf = (app: pg.Pool, businessId: string) => asBusiness(app, businessId, async db => {
  const row = (await db.query('SELECT secret_enc FROM payment_account WHERE business_id = $1', [businessId])).rows[0];
  return row ? unseal(row.secret_enc) : null;
});

/** Null when Paystack could not be reached or did not make sense, so nothing is known. */
export async function paystack(secret: string, path: string, body?: object): Promise<{ ok: boolean; status: number; message: string; data: any } | null> {
  try {
    const res = await fetch((process.env.PAYSTACK_URL ?? 'https://api.paystack.co') + path, {
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    });
    if (res.status >= 500) return null;
    const got = await res.json() as { status?: boolean; message?: string; data?: any };
    return { ok: res.ok && got.status !== false, status: res.status, message: String(got.message ?? ''), data: got.data };
  } catch {
    return null;
  }
}

type Charge = { id: string; status: 'pending' | 'code' | 'paid' | 'failed'; message: string; amount: number; age: number };
const COLUMNS = `id, status, message, amount_pesewas::int AS amount, (extract(epoch FROM now() - created_at) * 1000)::float AS age`;

/** What Paystack's answer means for a request. Anything unclear stays waiting. */
function read(data: any, amount: number): Pick<Charge, 'status' | 'message'> | null {
  const message = String(data?.display_text ?? data?.gateway_response ?? data?.message ?? '').slice(0, 200);
  if (data?.status === 'success') return data.amount === amount && (data.currency ?? 'GHS') === 'GHS' ? { status: 'paid', message } : null;
  if (data?.status === 'failed' || data?.status === 'reversed') return { status: 'failed', message };
  if (data?.status === 'send_otp') return { status: 'code', message };
  if (data?.status === 'pay_offline' || data?.status === 'pending') return { status: 'pending', message };
  return null;
}

/** Stores what is now known. A paid request is never changed again. */
const update = (app: pg.Pool, businessId: string, id: string, next: Pick<Charge, 'status' | 'message'>) =>
  asBusiness(app, businessId, async db => (await db.query(
    `UPDATE momo_charge SET status = CASE WHEN status = 'paid' THEN status ELSE $2 END, message = $3, updated_at = now() WHERE id = $1 RETURNING ${COLUMNS}`,
    [id, next.status, next.message])).rows[0] as Charge);

export function momoRoutes(pools: Pools) {
  const routes = new Hono();
  const find = (businessId: string, tillId: string, id: string) => asBusiness(pools.app, businessId, async db =>
    (await db.query(`SELECT ${COLUMNS} FROM momo_charge WHERE id = $1 AND till_id = $2`, [id, tillId])).rows[0] as Charge | undefined);
  const out = (c: Charge) => ({ status: c.status, message: c.message });

  routes.post('/', async c => {
    const who = await tillFromToken(pools.app, c.req.header('authorization'));
    if (!who) return c.json({ error: 'not signed in' }, 401);
    const { id, amount, phone, network } = await c.req.json<Record<string, any>>().catch(() => ({} as Record<string, any>));
    const number = momoNumber(String(phone ?? ''));
    if (!UUID.test(id ?? '') || !Number.isInteger(amount) || amount < 1 || amount > 100_000_000 || !number || !NETWORKS.some(n => n[0] === network)) {
      return c.json({ error: 'Check the number and the network.' }, 400);
    }
    // a till cannot keep prompting one person's phone
    const recent = await asBusiness(pools.app, who.businessId, db => db.query(
      `SELECT count(*)::int AS n FROM momo_charge WHERE phone = $1 AND id <> $2 AND created_at > now() - interval '10 minutes'`, [number, id]));
    if (recent.rows[0].n >= PER_PHONE) return c.json({ error: 'Too many requests to this number. Wait a few minutes, or take payment another way.' }, 429);
    const secret = await secretOf(pools.app, who.businessId);
    if (!secret) return c.json({ error: 'MoMo requests are not set up. The owner adds the Paystack key.' }, 409);
    // written down before Paystack is asked, so an answer can never arrive for a request nobody knows
    const made = await asBusiness(pools.app, who.businessId, db => db.query(
      `INSERT INTO momo_charge (id, business_id, till_id, amount_pesewas, phone, network, status) VALUES ($1,$2,$3,$4,$5,$6,'pending') ON CONFLICT (id) DO NOTHING`,
      [id, who.businessId, who.tillId, amount, number, network]));
    if (!made.rowCount) {
      const had = await find(who.businessId, who.tillId, id);
      return had ? c.json(out(had)) : c.json({ error: 'bad request' }, 400);
    }
    const got = await paystack(secret, '/charge', {
      // Paystack wants an email address; no customer's is collected
      email: 'momo@counter.example.com', amount, currency: 'GHS', reference: id, mobile_money: { phone: number, provider: network },
    });
    const next = got && !got.ok ? { status: 'failed' as const, message: got.data?.message ?? got.message } : got && read(got.data, amount);
    return c.json(next ? out(await update(pools.app, who.businessId, id, next)) : { status: 'pending', message: '' });
  });

  /** Asked every few seconds while the cashier waits. */
  routes.get('/:id', async c => {
    const who = await tillFromToken(pools.app, c.req.header('authorization'));
    if (!who) return c.json({ error: 'not signed in' }, 401);
    const id = c.req.param('id');
    let charge = UUID.test(id) ? await find(who.businessId, who.tillId, id) : undefined;
    if (!charge) return c.json({ error: 'no such request' }, 404);
    if (charge.status === 'pending') {
      const secret = await secretOf(pools.app, who.businessId);
      const got = secret && await paystack(secret, `/transaction/verify/${id}`);
      let next = got && got.ok ? read(got.data, charge.amount) : null;
      // "abandoned" is also what an unanswered request looks like, so it is given time first
      if (got && got.ok && got.data?.status === 'abandoned' && charge.age > WAIT_MS) next = { status: 'failed', message: 'Not approved in time.' };
      if (next && next.status !== 'pending') charge = await update(pools.app, who.businessId, id, next);
    }
    return c.json(out(charge));
  });

  routes.post('/:id/code', async c => {
    const who = await tillFromToken(pools.app, c.req.header('authorization'));
    if (!who) return c.json({ error: 'not signed in' }, 401);
    const id = c.req.param('id');
    const { code } = await c.req.json<{ code?: unknown }>().catch(() => ({ code: undefined }));
    const charge = UUID.test(id) ? await find(who.businessId, who.tillId, id) : undefined;
    const secret = charge && await secretOf(pools.app, who.businessId);
    if (!charge || !secret) return c.json({ error: 'no such request' }, 404);
    if (typeof code !== 'string' || !/^\d{3,10}$/.test(code)) return c.json({ error: 'Type the digits the customer reads out.' }, 400);
    const got = await paystack(secret, '/charge/submit_otp', { otp: code, reference: id });
    if (!got) return c.json({ status: 'pending', message: '' });
    const next = got.ok ? read(got.data, charge.amount) : { status: 'code' as const, message: got.data?.message ?? got.message };
    return c.json(next ? out(await update(pools.app, who.businessId, id, next)) : { status: 'pending', message: '' });
  });

  return routes;
}

/** Paystack calls this, signed with the shop's own key. */
export function webhookRoutes(pools: Pools) {
  const routes = new Hono();
  routes.post('/webhook/:businessId', async c => {
    const businessId = c.req.param('businessId');
    const raw = await c.req.text();
    const secret = UUID.test(businessId) ? await secretOf(pools.app, businessId) : null;
    const signed = Buffer.from(c.req.header('x-paystack-signature') ?? '', 'hex');
    const want = secret && createHmac('sha512', secret).update(raw).digest();
    if (!want || signed.length !== want.length || !timingSafeEqual(signed, want)) return c.json({ error: 'bad signature' }, 401);
    const { event, data } = JSON.parse(raw) as { event?: string; data?: any };
    if (event === 'charge.success' && UUID.test(data?.reference ?? '')) {
      const charge = await asBusiness(pools.app, businessId, async db =>
        (await db.query(`SELECT ${COLUMNS} FROM momo_charge WHERE id = $1`, [data.reference])).rows[0] as Charge | undefined);
      const next = charge && read(data, charge.amount);
      if (next) await update(pools.app, businessId, data.reference, next);
    }
    return c.json({});
  });
  return routes;
}
