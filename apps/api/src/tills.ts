// Enrolling tills, turning them off, and the short token an enrolled till works with.
import { moneyRoutes } from './money.ts';
import { productRoutes } from './products.ts';
import { staffRoutes } from './staff.ts';
import { stockRoutes } from './stock.ts';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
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
export type { Pools };
const audit = (db: pg.PoolClient, businessId: string, action: string, tillId: string, userId: string | null = null) =>
  db.query('INSERT INTO audit_event (business_id, user_id, till_id, action) VALUES ($1,$2,$3,$4)', [businessId, userId, tillId, action]);

export function ownerRoutes(pools: Pools, auth: ReturnType<typeof makeAuth>) {
  const routes = new Hono<{ Variables: { businessId: string; userId: string } }>();
  const session = (c: Context) => auth.api.getSession({ headers: c.req.raw.headers });

  // who is signed in, and which businesses they own
  routes.get('/me', async c => {
    const found = await session(c);
    if (!found) return c.json({ error: 'not signed in' }, 401);
    const owned = found.user.twoFactorEnabled
      ? (await pools.auth.query("SELECT business_id FROM membership WHERE user_id = $1 AND role = 'owner' ORDER BY business_id", [found.user.id])).rows
      : [];
    const businesses = await Promise.all(owned.map(async r => (await asBusiness(pools.app, r.business_id,
      db => db.query('SELECT id, name FROM business WHERE id = $1', [r.business_id]))).rows[0]));
    return c.json({ name: found.user.name, twoFactor: !!found.user.twoFactorEnabled, businesses });
  });

  /** Everything below is for an owner of the business named, signed in with a second factor. */
  const ownerOnly: MiddlewareHandler<{ Variables: { businessId: string; userId: string } }> = async (c, next) => {
    // a form on another site cannot send JSON without the browser asking first
    if (c.req.method !== 'GET' && !c.req.header('content-type')?.startsWith('application/json')) return c.json({ error: 'send JSON' }, 415);
    const found = await session(c);
    if (!found) return c.json({ error: 'not signed in' }, 401);
    // once it is on, Better Auth gives no session without it
    if (!found.user.twoFactorEnabled) return c.json({ error: 'set up your authenticator app first' }, 403);
    const businessId = c.req.method === 'GET' ? c.req.query('businessId')
      : (await c.req.json().catch(() => ({})) as { businessId?: string }).businessId;
    if (!UUID.test(businessId ?? '')) return c.json({ error: 'bad request' }, 400);
    const role = await pools.auth.query("SELECT 1 FROM membership WHERE user_id = $1 AND business_id = $2 AND role = 'owner'", [found.user.id, businessId]);
    if (!role.rowCount) return c.json({ error: 'only an owner of this business can do that' }, 403);
    c.set('businessId', businessId!);
    c.set('userId', found.user.id);
    await next();
  };

  routes.get('/tills', ownerOnly, async c => c.json(await asBusiness(pools.app, c.var.businessId, async db => ({
    tills: (await db.query(
      `SELECT t.id, t.code, t.name, b.name AS "branchName", k.enrolled_at AS "enrolledAt",
         CASE WHEN k.till_id IS NULL THEN 'new' WHEN k.revoked_at IS NULL THEN 'on' ELSE 'off' END AS status,
         (SELECT max(received_at) FROM sale WHERE till_id = t.id) AS "lastSaleAt",
         (SELECT count(DISTINCT f.sale_id)::int FROM sale_flag f JOIN sale s ON s.id = f.sale_id WHERE s.till_id = t.id) AS flagged
       FROM till t JOIN branch b ON b.id = t.branch_id LEFT JOIN till_credential k ON k.till_id = t.id
       ORDER BY b.name, t.code`)).rows,
    branches: (await db.query('SELECT id, name, code FROM branch ORDER BY name')).rows,
  }))));

  routes.get('/flags', ownerOnly, async c => c.json((await asBusiness(pools.app, c.var.businessId, db => db.query(
    `SELECT f.id, s.receipt_no AS "receiptNo", f.reason, l.name AS item, l.unit_price_pesewas::int AS "soldPesewas",
       coalesce(z.price_pesewas, p.price_pesewas)::int AS "pricePesewas", l.tax_class AS "soldClass", p.tax_class AS "itsClass"
     FROM sale_flag f JOIN sale s ON s.id = f.sale_id
     LEFT JOIN sale_line l ON l.sale_id = s.id AND l.line_no = substring(f.reason FROM '^line ([0-9]+):')::int
     LEFT JOIN product p ON p.id = l.product_id LEFT JOIN product_size z ON z.id = l.size_id
     ORDER BY f.created_at DESC, s.receipt_no LIMIT 100`))).rows));

  routes.post('/tills', ownerOnly, async c => {
    const { businessId, userId } = c.var;
    const { branchId, name } = await c.req.json() as { branchId?: string; name?: unknown };
    if (!UUID.test(branchId ?? '') || typeof name !== 'string' || name.length > 40) return c.json({ error: 'bad request' }, 400);
    const made = await asBusiness(pools.app, businessId, async db => {
      // one at a time per branch, so two new tills do not get the same code
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [branchId]);
      const branch = (await db.query('SELECT code FROM branch WHERE id = $1', [branchId])).rows[0];
      if (!branch) return null;
      const n = (await db.query(
        `SELECT coalesce(max(substring(code FROM '-([0-9]+)$')::int), 0) + 1 AS n FROM till WHERE branch_id = $1`, [branchId])).rows[0].n;
      const till = (await db.query(
        'INSERT INTO till (id, business_id, branch_id, code, name) VALUES (gen_random_uuid(),$1,$2,$3,$4) RETURNING id, code',
        [businessId, branchId, `${branch.code}-${n}`, name.trim() || `Till ${n}`])).rows[0];
      await audit(db, businessId, 'till added', till.id, userId);
      return till;
    });
    return made ? c.json(made) : c.json({ error: 'no such branch' }, 404);
  });

  /** For routes about one till: it must be this business's. */
  const oneTill: MiddlewareHandler<{ Variables: { businessId: string; userId: string } }> = async (c, next) => {
    const tillId = c.req.param('tillId') ?? '';
    const till = UUID.test(tillId) && (await asBusiness(pools.app, c.var.businessId, db => db.query('SELECT 1 FROM till WHERE id = $1', [tillId]))).rowCount;
    if (!till) return c.json({ error: 'no such till' }, 404);
    await next();
  };

  routes.post('/tills/:tillId/enrolment-code', ownerOnly, oneTill, async c => {
    const { businessId, userId } = c.var;
    const tillId = c.req.param('tillId');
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

  routes.post('/tills/:tillId/revoke', ownerOnly, oneTill, async c => {
    const { businessId, userId } = c.var;
    const tillId = c.req.param('tillId');
    await asBusiness(pools.app, businessId, async db => {
      await db.query('UPDATE till_credential SET revoked_at = now() WHERE till_id = $1 AND revoked_at IS NULL', [tillId]);
      await audit(db, businessId, 'till turned off', tillId, userId);
    });
    return c.json({ revoked: true });
  });

  productRoutes(routes, pools, ownerOnly);
  staffRoutes(routes, pools, ownerOnly);
  stockRoutes(routes, pools, ownerOnly);
  moneyRoutes(routes, pools, ownerOnly);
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
        `SELECT code, (SELECT coalesce(max(substring(return_no FROM '[0-9]+$')::int), 0) FROM
            (SELECT return_no FROM sale_return WHERE till_id = $1 UNION ALL SELECT receipt_no FROM rejected_write WHERE till_id = $1) r
            WHERE starts_with(return_no, till.code || '-R')) AS "lastReturn", (SELECT coalesce(max(substring(receipt_no FROM '[0-9]+$')::int), 0) FROM
            (SELECT receipt_no FROM sale WHERE till_id = $1 UNION ALL SELECT receipt_no FROM rejected_write WHERE till_id = $1) r
            WHERE starts_with(receipt_no, till.code || '-')) AS last
         FROM till WHERE id = $1`, [tillId])).rows[0];
    });
    return c.json({ tillId, tillCode: till.code, credential: `${businessId}.${tillId}.${secret}`, lastReceiptNo: till.last, lastReturnNo: till.lastReturn });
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
