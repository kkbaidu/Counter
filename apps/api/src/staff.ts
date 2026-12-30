// The owner's routes for staff, shifts and the activity log.
import type { Hono, MiddlewareHandler } from 'hono';
import { hashPin, isPin, ROLES } from '@counter/domain';
import { asBusiness } from './database.ts';
import type { Pools } from './tills.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Env = { Variables: { businessId: string; userId: string } };

export function staffRoutes(routes: Hono<Env>, pools: Pools, ownerOnly: MiddlewareHandler<Env>) {
  const read = <T>(businessId: string, sql: string) => asBusiness(pools.app, businessId, async db => (await db.query(sql)).rows as T[]);

  routes.get('/staff', ownerOnly, async c => c.json(await read(c.var.businessId,
    `SELECT s.id, s.name, s.role, s.active,
       (SELECT max(device_time) FROM shift WHERE staff_id = s.id) AS "lastShiftAt"
     FROM staff s ORDER BY s.active DESC, s.name`)));

  /** Adds a person, or changes one. An empty PIN keeps the old one. */
  async function save(c: any, id: string | null) {
    const { businessId, userId } = c.var;
    const { name, role, pin, active = true } = await c.req.json();
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 40 || !ROLES.includes(role) || typeof active !== 'boolean'
      || (pin ? typeof pin !== 'string' || !isPin(pin) : !id)) return c.json({ error: 'A person needs a name, a job and a 4-digit PIN.' }, 400);
    const pinHash = pin ? await hashPin(pin) : null;
    try {
      const found = await asBusiness(pools.app, businessId, async db => {
        const r = id
          ? await db.query('UPDATE staff SET name=$1, role=$2, active=$3, pin_hash=coalesce($4, pin_hash) WHERE id=$5', [name.trim(), role, active, pinHash, id])
          : await db.query('INSERT INTO staff (business_id, name, role, pin_hash) VALUES ($1,$2,$3,$4)', [businessId, name.trim(), role, pinHash]);
        if (r.rowCount) {
          await db.query('INSERT INTO audit_event (business_id, user_id, action) VALUES ($1,$2,$3)',
            [businessId, userId, `${!id ? 'staff added' : active ? 'staff changed' : 'staff turned off'}: ${name.trim()}${id && pin ? ' (new PIN)' : ''}`]);
        }
        return !!r.rowCount;
      });
      return found ? c.json({}) : c.json({ error: 'no such person' }, 404);
    } catch (e: any) {
      if (e.code === '23505') return c.json({ error: 'Someone already has that name.' }, 409);
      throw e;
    }
  }
  routes.post('/staff', ownerOnly, c => save(c, null));
  routes.post('/staff/:id', ownerOnly, c => {
    const id = c.req.param('id');
    return UUID.test(id) ? save(c, id) : c.json({ error: 'no such person' }, 404);
  });

  // what should be in the drawer is worked out again here, from what actually arrived
  routes.get('/shifts', ownerOnly, async c => c.json(await read(c.var.businessId,
    `SELECT s.id, t.code AS till, k.name AS cashier, s.device_time AS "openedAt", c.device_time AS "closedAt", e.name AS "closedBy", c.note,
       c.counted_pesewas::int AS counted,
       (s.float_pesewas
         + coalesce((SELECT sum(total_pesewas) FROM sale WHERE shift_id = s.id), 0)
         - coalesce((SELECT sum(p.amount_pesewas) FROM payment p JOIN sale x ON x.id = p.sale_id WHERE x.shift_id = s.id AND p.method <> 'cash'), 0)
         - coalesce((SELECT sum(refund_pesewas - credit_pesewas) FROM sale_return WHERE shift_id = s.id), 0)
         + coalesce((SELECT sum(amount_pesewas) FROM debt_entry WHERE shift_id = s.id AND method = 'cash'), 0)
         + coalesce((SELECT sum(CASE direction WHEN 'in' THEN amount_pesewas ELSE -amount_pesewas END) FROM cash_movement WHERE shift_id = s.id), 0))::int AS expected
     FROM shift s JOIN till t ON t.id = s.till_id JOIN staff k ON k.id = s.staff_id
     LEFT JOIN shift_close c ON c.shift_id = s.id LEFT JOIN staff e ON e.id = c.closed_by
     ORDER BY s.device_time DESC LIMIT 60`)));

  routes.get('/activity', ownerOnly, async c => c.json(await read(c.var.businessId,
    `SELECT * FROM (
       SELECT e.device_time AS at, e.kind, s.name AS who, b.name AS "by", t.code AS till, e.amount_pesewas::int AS amount, NULL AS text
         FROM till_event e JOIN staff s ON s.id = e.staff_id JOIN till t ON t.id = e.till_id LEFT JOIN staff b ON b.id = e.by_staff_id
       UNION ALL SELECT m.device_time, 'cash_' || m.direction, s.name, NULL, t.code, m.amount_pesewas::int, m.reason
         FROM cash_movement m JOIN staff s ON s.id = m.staff_id JOIN shift h ON h.id = m.shift_id JOIN till t ON t.id = h.till_id
       UNION ALL SELECT r.device_time, 'return', k.name, b.name, t.code, r.refund_pesewas::int, r.reason
         FROM sale_return r JOIN till t ON t.id = r.till_id LEFT JOIN staff k ON k.id = r.staff_id LEFT JOIN staff b ON b.id = r.approved_by
       UNION ALL SELECT d.device_time, 'stock_' || d.kind, k.name, NULL, t.code,
           (SELECT sum(qty)::int FROM stock_doc_line WHERE doc_id = d.id),
           CASE d.kind WHEN 'writeoff' THEN (SELECT string_agg(p.name, ', ') FROM stock_doc_line l JOIN product p ON p.id = l.product_id WHERE l.doc_id = d.id) || ', ' || lower(d.reason)
             ELSE (SELECT count(*)::text FROM stock_doc_line WHERE doc_id = d.id) END
         FROM stock_doc d JOIN till t ON t.id = d.till_id LEFT JOIN staff k ON k.id = d.staff_id
       UNION ALL SELECT d.device_time, 'repaid', k.name, c.name, t.code, d.amount_pesewas::int, d.method
         FROM debt_entry d JOIN customer c ON c.id = d.customer_id JOIN till t ON t.id = d.till_id LEFT JOIN staff k ON k.id = d.staff_id
       UNION ALL SELECT a.at, 'owner', NULL, NULL, t.code, NULL, a.action FROM audit_event a LEFT JOIN till t ON t.id = a.till_id
     ) x ORDER BY at DESC LIMIT 100`)));
}
