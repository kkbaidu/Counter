// Enrolling tills, turning them off, and the short token an enrolled till works with.
import { Hono } from 'hono';
import { jwtVerify, SignJWT } from 'jose';
import type pg from 'pg';
import { asBusiness, env } from './database.ts';
import type { makeAuth } from './auth.ts';
import { hash, matches, newCode, newSecret, plain } from './secrets.ts';
import type { Who } from './upload.ts';

const CODE_MINUTES = 10;
/** Short, because sync keeps working on a token until it expires, even after a till is turned off. */
const TOKEN_SECONDS = 5 * 60;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const key = () => Buffer.from(env('PS_JWT_K'), 'base64url');

type Pools = { app: pg.Pool; auth: pg.Pool };
const audit = (db: pg.PoolClient, businessId: string, action: string, tillId: string, userId: string | null = null) =>
  db.query('INSERT INTO audit_event (business_id, user_id, till_id, action) VALUES ($1,$2,$3,$4)', [businessId, userId, tillId, action]);

export function ownerRoutes(pools: Pools, auth: ReturnType<typeof makeAuth>) {
  const routes = new Hono<{ Variables: { businessId: string; userId: string; tillId: string } }>();

  routes.use('/tills/:tillId/*', async (c, next) => {
    // a form on another site cannot send JSON without the browser asking first
    if (!c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: 'send JSON' }, 415);
    const found = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!found) return c.json({ error: 'not signed in' }, 401);
    // once it is on, Better Auth gives no session without it
    if (!found.user.twoFactorEnabled) return c.json({ error: 'set up your authenticator app first' }, 403);
    const { businessId } = await c.req.json().catch(() => ({})) as { businessId?: string };
    const tillId = c.req.param('tillId');
    if (!UUID.test(businessId ?? '') || !UUID.test(tillId)) return c.json({ error: 'bad request' }, 400);
    const role = await pools.auth.query("SELECT 1 FROM membership WHERE user_id = $1 AND business_id = $2 AND role = 'owner'", [found.user.id, businessId]);
    if (!role.rowCount) return c.json({ error: 'only an owner of this business can do that' }, 403);
    const till = await asBusiness(pools.app, businessId!, db => db.query('SELECT 1 FROM till WHERE id = $1', [tillId]));
    if (!till.rowCount) return c.json({ error: 'no such till' }, 404);
    c.set('businessId', businessId!);
    c.set('userId', found.user.id);
    c.set('tillId', tillId);
    await next();
  });

  routes.post('/tills/:tillId/enrolment-code', async c => {
    const { businessId, userId, tillId } = c.var;
    const code = newCode();
    const made = await asBusiness(pools.app, businessId, async db => {
      const r = await db.query(
        `INSERT INTO enrolment_code (code_hash, business_id, till_id, expires_at)
         VALUES ($1,$2,$3, now() + make_interval(mins => $4)) RETURNING expires_at`,
        [hash(plain(code)), businessId, tillId, CODE_MINUTES]);
      await audit(db, businessId, 'enrolment code made', tillId, userId);
      return r.rows[0];
    });
    return c.json({ code, expiresAt: made.expires_at });
  });

  routes.post('/tills/:tillId/revoke', async c => {
    const { businessId, userId, tillId } = c.var;
    await asBusiness(pools.app, businessId, async db => {
      await db.query('UPDATE till_credential SET revoked_at = now() WHERE till_id = $1 AND revoked_at IS NULL', [tillId]);
      await audit(db, businessId, 'till turned off', tillId, userId);
    });
    return c.json({ revoked: true });
  });

  return routes;
}

export function tillRoutes(pools: Pools) {
  const routes = new Hono();

  routes.post('/enrol', async c => {
    const { code } = await c.req.json().catch(() => ({})) as { code?: unknown };
    // one statement, so two tills cannot both use a code
    const used = await pools.auth.query(
      'UPDATE enrolment_code SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING business_id, till_id',
      [hash(plain(String(code ?? '')))]);
    if (!used.rowCount) return c.json({ error: 'that code is wrong, used or out of date' }, 401);
    const { business_id: businessId, till_id: tillId } = used.rows[0];
    const secret = newSecret();
    const till = await asBusiness(pools.app, businessId, async db => {
      await db.query(
        `INSERT INTO till_credential (till_id, business_id, secret_hash) VALUES ($1,$2,$3)
         ON CONFLICT (till_id) DO UPDATE SET secret_hash = excluded.secret_hash, generation = till_credential.generation + 1,
           enrolled_at = now(), revoked_at = NULL`, [tillId, businessId, hash(secret)]);
      await audit(db, businessId, 'till enrolled', tillId);
      // receipt numbers carry on from the highest the server has seen, refused sales included
      return (await db.query(
        `SELECT code, (SELECT coalesce(max(substring(receipt_no FROM '[0-9]+$')::int), 0) FROM
            (SELECT receipt_no FROM sale WHERE till_id = $1 UNION ALL SELECT receipt_no FROM rejected_write WHERE till_id = $1) r
            WHERE starts_with(receipt_no, till.code || '-')) AS last
         FROM till WHERE id = $1`, [tillId])).rows[0];
    });
    return c.json({ tillId, tillCode: till.code, credential: `${businessId}.${tillId}.${secret}`, lastReceiptNo: till.last });
  });

  routes.post('/token', async c => {
    const [businessId = '', tillId = '', secret = ''] = (c.req.header('authorization')?.replace('Device ', '') ?? '').split('.');
    const found = UUID.test(businessId) && UUID.test(tillId) ? (await asBusiness(pools.app, businessId, db => db.query(
      `SELECT k.secret_hash, k.generation, t.code FROM till_credential k JOIN till t ON t.id = k.till_id
       WHERE k.till_id = $1 AND k.revoked_at IS NULL`, [tillId]))).rows[0] : undefined;
    if (!found || !matches(secret, found.secret_hash)) return c.json({ error: 'this till is not enrolled' }, 401);
    const now = Math.floor(Date.now() / 1000);
    const token = await new SignJWT({ business_id: businessId, till_id: tillId, till_code: found.code, generation: found.generation })
      .setProtectedHeader({ alg: 'HS256', kid: 'dev' }).setSubject(tillId).setAudience('counter-dev')
      .setIssuedAt(now).setExpirationTime(now + TOKEN_SECONDS).sign(key());
    return c.json({ token });
  });

  return routes;
}

/** Who is uploading, or null. Checked against the database each time, so turning a till off is immediate. */
export async function tillFromToken(app: pg.Pool, header: string | undefined): Promise<Who | null> {
  let p: Record<string, any>;
  try {
    ({ payload: p } = await jwtVerify(header?.replace('Bearer ', '') ?? '', key(), { audience: 'counter-dev', algorithms: ['HS256'] }));
  } catch {
    return null;
  }
  const live = await asBusiness(app, p.business_id, db => db.query(
    'SELECT 1 FROM till_credential WHERE till_id = $1 AND generation = $2 AND revoked_at IS NULL', [p.till_id, p.generation]));
  return live.rowCount ? { businessId: p.business_id, tillId: p.till_id, tillCode: p.till_code } : null;
}
