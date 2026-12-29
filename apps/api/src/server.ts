import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { jwtVerify, SignJWT } from 'jose';
import pg from 'pg';
import { applyTransaction, asBusiness, type Op, type Who } from './upload.ts';

const env = (name: string) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();
const key = Buffer.from(env('PS_JWT_K'), 'base64url');
const pool = new pg.Pool({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'counter_app', password: env('PG_APP_PASSWORD') });
pool.on('error', e => console.error('database connection lost:', e.message));

const app = new Hono();
app.use('*', cors({ origin: ['http://localhost:5190'] }));

// DEVELOPMENT ONLY: stands in for till enrolment and sign-in, which are Phase 1.
const SAMPLE_BUSINESS = '00000000-0000-4000-8000-000000000001';
app.get('/dev/token', async c => {
  const found = await asBusiness(pool, c.req.query('business') ?? SAMPLE_BUSINESS,
    db => db.query('SELECT id, business_id, code FROM till WHERE code = $1', [c.req.query('till')]));
  if (!found.rowCount) return c.json({ error: 'no such till' }, 404);
  const { id, business_id, code } = found.rows[0];
  const now = Math.floor(Date.now() / 1000);
  const token = await new SignJWT({ business_id, till_id: id, till_code: code })
    .setProtectedHeader({ alg: 'HS256', kid: 'dev' }).setSubject(id).setAudience('counter-dev')
    .setIssuedAt(now).setExpirationTime(now + 15 * 60).sign(key);
  return c.json({ token, tillId: id, tillCode: code });
});

app.post('/upload', async c => {
  let who: Who;
  try {
    const { payload: p } = await jwtVerify(c.req.header('authorization')?.replace('Bearer ', '') ?? '', key, { audience: 'counter-dev', algorithms: ['HS256'] });
    who = { businessId: p.business_id as string, tillId: p.till_id as string, tillCode: p.till_code as string };
  } catch {
    return c.json({ error: 'not signed in' }, 401);
  }
  const body = (await c.req.json().catch(() => null)) as { ops?: Op[] } | null;
  if (!Array.isArray(body?.ops) || !body.ops?.length) return c.json({ error: 'no operations' }, 400);
  const result = await applyTransaction(pool, who, body.ops);
  return c.json(result);
});

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 56060 }, () => console.log('api on 127.0.0.1:56060'));
