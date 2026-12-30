// The owner's routes for stock. Stock is what the movements add up to; nothing here edits one.
import type { Hono, MiddlewareHandler } from 'hono';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { asBusiness } from './database.ts';
import type { Pools } from './tills.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Env = { Variables: { businessId: string; userId: string } };
class Refused extends Error {
  status: 400 | 404 | 409;
  constructor(status: 400 | 404 | 409, message: string) { super(message); this.status = status; }
}
const whole = (v: unknown, min: number, max: number) => {
  if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > max) throw new Refused(400, 'bad request');
  return v as number;
};
const short = (v: unknown) => (typeof v === 'string' ? v.trim().slice(0, 80) : '');

// a sum of movements means nothing until a delivery or a checked count has said what is there
const PRODUCTS = `SELECT p.id, p.name, p.photo, p.price_pesewas::int AS price, p.low_at AS "lowAt", p.barcode,
    coalesce((SELECT sum(qty) FROM stock_movement WHERE product_id = p.id), 0)::int AS have,
    EXISTS (SELECT 1 FROM stock_doc_line l JOIN stock_doc d ON d.id = l.doc_id LEFT JOIN stock_count_decision k ON k.doc_id = d.id
      WHERE l.product_id = p.id AND (d.kind IN ('delivery', 'adjust') OR k.decision = 'corrected')) AS counted,
    coalesce((SELECT json_agg(json_build_object('name', z.name, 'pieces', z.pieces) ORDER BY z.pieces DESC)
      FROM product_size z WHERE z.product_id = p.id AND z.active AND z.pieces > 1), '[]') AS sizes
  FROM product p`;

/** A count's lines beside what the movements said was there at the moment of counting. */
const COUNT_LINES = `SELECT p.id AS "productId", p.name, p.photo, p.price_pesewas::int AS price, l.qty AS counted,
    coalesce((SELECT sum(qty) FROM stock_movement m WHERE m.product_id = p.id AND m.at <= d.device_time), 0)::int AS expected
  FROM stock_doc d JOIN stock_doc_line l ON l.doc_id = d.id JOIN product p ON p.id = l.product_id
  WHERE d.id = $1 AND d.kind = 'count' ORDER BY p.name`;

const move = (db: pg.PoolClient, businessId: string, productId: string, qty: number, kind: string, docId: string, at: string | Date) =>
  db.query('INSERT INTO stock_movement (business_id, product_id, qty, kind, doc_id, at) VALUES ($1,$2,$3,$4,$5,$6)', [businessId, productId, qty, kind, docId, at]);
const note = (db: pg.PoolClient, businessId: string, userId: string, action: string) =>
  db.query('INSERT INTO audit_event (business_id, user_id, action) VALUES ($1,$2,$3)', [businessId, userId, action]);
const named = async (db: pg.PoolClient, id: string) => {
  const p = UUID.test(id) && (await db.query('SELECT name FROM product WHERE id = $1', [id])).rows[0];
  if (!p) throw new Refused(404, 'no such product');
  return p.name as string;
};

export function stockRoutes(routes: Hono<Env>, pools: Pools, ownerOnly: MiddlewareHandler<Env>) {
  const run = async (c: any, work: (db: pg.PoolClient) => Promise<object>) => {
    try {
      return c.json(await asBusiness(pools.app, c.var.businessId, work));
    } catch (e: any) {
      if (e instanceof Refused) return c.json({ error: e.message }, e.status);
      throw e;
    }
  };

  routes.get('/stock', ownerOnly, c => run(c, async db => ({
    products: (await db.query(`${PRODUCTS} WHERE p.active ORDER BY p.name`)).rows,
    counts: (await db.query(
      `SELECT d.id, s.name AS who, d.device_time AS at FROM stock_doc d LEFT JOIN staff s ON s.id = d.staff_id
       WHERE d.kind = 'count' AND NOT EXISTS (SELECT 1 FROM stock_count_decision k WHERE k.doc_id = d.id) ORDER BY d.device_time`)).rows,
  })));

  routes.get('/stock/:id', ownerOnly, c => run(c, async db => {
    const id = c.req.param('id')!;
    await named(db, id);
    const product = (await db.query(`${PRODUCTS} WHERE p.id = $1`, [id])).rows[0];
    // what was on the shelf at the end of each of the last 14 days
    const days = (await db.query(
      `SELECT g.day::date::text AS day, coalesce((SELECT sum(qty) FROM stock_movement WHERE product_id = $1 AND at < g.day + interval '1 day'), 0)::int AS have,
         EXISTS (SELECT 1 FROM stock_movement WHERE product_id = $1 AND kind = 'receipt' AND at >= g.day AND at < g.day + interval '1 day') AS delivery
       FROM generate_series(date_trunc('day', now()) - interval '13 days', date_trunc('day', now()), interval '1 day') g(day) ORDER BY 1`, [id])).rows;
    const soldWeek = (await db.query(`SELECT coalesce(-sum(qty), 0)::int AS n FROM stock_movement WHERE product_id = $1 AND kind = 'sale' AND at > now() - interval '7 days'`, [id])).rows[0].n;
    // sales are one line per day; everything else is listed on its own
    const history = (await db.query(
      `SELECT * FROM (
         SELECT max(at) AS at, 'sale' AS kind, sum(qty)::int AS qty, NULL AS who, NULL AS detail FROM stock_movement
           WHERE product_id = $1 AND kind = 'sale' GROUP BY date_trunc('day', at)
         UNION ALL SELECT m.at, m.kind, m.qty, coalesce(s.name, b.name), concat_ws(' · ', nullif(d.reason, ''), nullif(d.supplier, ''), 'expires ' || l.expires)
           FROM stock_movement m LEFT JOIN stock_doc d ON d.id = m.doc_id
           LEFT JOIN stock_doc_line l ON l.doc_id = m.doc_id AND l.product_id = m.product_id
           LEFT JOIN staff s ON s.id = d.staff_id
           LEFT JOIN sale_return r ON r.id = m.return_id LEFT JOIN staff b ON b.id = r.approved_by
           WHERE m.product_id = $1 AND m.kind <> 'sale'
       ) h ORDER BY at DESC LIMIT 30`, [id])).rows;
    return { product, days, soldWeek, history };
  }));

  routes.post('/stock/:id/low', ownerOnly, async c => {
    const { lowAt } = await c.req.json<Record<string, any>>();
    return run(c, async db => {
      const id = c.req.param('id')!;
      const name = await named(db, id);
      const level = whole(lowAt, 0, 1_000_000);
      await db.query('UPDATE product SET low_at = $1 WHERE id = $2', [level, id]);
      await note(db, c.var.businessId, c.var.userId, `low stock warning: ${name}, ${level}`);
      return {};
    });
  });

  routes.post('/stock/:id/adjust', ownerOnly, async c => {
    const { qty, reason } = await c.req.json<Record<string, any>>();
    const { businessId, userId } = c.var;
    return run(c, async db => {
      const id = c.req.param('id')!;
      const name = await named(db, id);
      const change = whole(qty, -1_000_000, 1_000_000);
      if (!change || !short(reason)) throw new Refused(400, 'Say how many and why.');
      const doc = randomUUID(), at = new Date();
      await db.query("INSERT INTO stock_doc (id, business_id, kind, user_id, reason, device_time) VALUES ($1,$2,'adjust',$3,$4,$5)", [doc, businessId, userId, short(reason), at]);
      await db.query('INSERT INTO stock_doc_line (id, business_id, doc_id, product_id, qty) VALUES ($1,$2,$3,$4,$5)', [randomUUID(), businessId, doc, id, change]);
      await move(db, businessId, id, change, 'adjust', doc, at);
      await note(db, businessId, userId, `stock adjusted: ${name}, ${change > 0 ? '+' : ''}${change}, ${short(reason)}`);
      return {};
    });
  });

  routes.post('/delivery', ownerOnly, async c => {
    // the form's own id, so a second press or a repeated request adds nothing
    const { id, supplier, noteNo, lines } = await c.req.json<Record<string, any>>();
    const { businessId, userId } = c.var;
    return run(c, async db => {
      if (!UUID.test(id) || !Array.isArray(lines) || !lines.length || lines.length > 500) throw new Refused(400, 'bad request');
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 3))', [businessId]);
      if ((await db.query('SELECT 1 FROM stock_doc WHERE id = $1', [id])).rowCount) return {};
      const at = new Date();
      await db.query("INSERT INTO stock_doc (id, business_id, kind, user_id, supplier, note_no, device_time) VALUES ($1,$2,'delivery',$3,$4,$5,$6)",
        [id, businessId, userId, short(supplier), short(noteNo), at]);
      let pieces = 0;
      for (const l of lines) {
        await named(db, l?.productId);
        const qty = whole(l.qty, 1, 1_000_000);
        const cost = l.cost === null || l.cost === undefined ? null : whole(l.cost, 0, 1e11);
        if (l.expires && !/^\d{4}-\d{2}-\d{2}$/.test(l.expires)) throw new Refused(400, 'bad request');
        await db.query('INSERT INTO stock_doc_line (id, business_id, doc_id, product_id, qty, cost_pesewas, expires) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [randomUUID(), businessId, id, l.productId, qty, cost, l.expires || null]);
        await move(db, businessId, l.productId, qty, 'receipt', id, at);
        pieces += qty;
      }
      await note(db, businessId, userId, `delivery received: ${pieces} items${short(supplier) ? ` from ${short(supplier)}` : ''}`);
      return {};
    });
  });

  routes.get('/counts/:id', ownerOnly, c => run(c, async db => {
    const id = c.req.param('id')!;
    const doc = UUID.test(id) && (await db.query(
      `SELECT s.name AS who, d.device_time AS at FROM stock_doc d LEFT JOIN staff s ON s.id = d.staff_id WHERE d.id = $1 AND d.kind = 'count'`, [id])).rows[0];
    if (!doc) throw new Refused(404, 'no such count');
    return { ...doc, lines: (await db.query(COUNT_LINES, [id])).rows };
  }));

  routes.post('/counts/:id', ownerOnly, async c => {
    const { decision } = await c.req.json<Record<string, any>>();
    const { businessId, userId } = c.var;
    return run(c, async db => {
      const id = c.req.param('id')!;
      if (!['corrected', 'recount'].includes(decision)) throw new Refused(400, 'bad request');
      const doc = UUID.test(id) && (await db.query("SELECT device_time FROM stock_doc WHERE id = $1 AND kind = 'count'", [id])).rows[0];
      if (!doc) throw new Refused(404, 'no such count');
      const first = await db.query('INSERT INTO stock_count_decision (business_id, doc_id, decision, user_id) VALUES ($1,$2,$3,$4) ON CONFLICT (doc_id) DO NOTHING',
        [businessId, id, decision, userId]);
      if (!first.rowCount) throw new Refused(409, 'That count has already been dealt with.');
      if (decision === 'corrected') {
        for (const l of (await db.query(COUNT_LINES, [id])).rows) {
          if (l.counted !== l.expected) await move(db, businessId, l.productId, l.counted - l.expected, 'count', id, doc.device_time);
        }
      }
      await note(db, businessId, userId, decision === 'corrected' ? 'stock corrected from a count' : 'recount asked for');
      return {};
    });
  });
}
