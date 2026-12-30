// The owner's money screens. Everything is worked out from the records that arrived; Ghana keeps GMT, so a day is a UTC day.
import type { Hono, MiddlewareHandler } from 'hono';
import type pg from 'pg';
import { debtState, momoNumber, stockStatus } from '@counter/domain';
import { asBusiness } from './database.ts';
import { paystack, seal, secretOf } from './momo.ts';
import type { Pools } from './tills.ts';
import { DEBT } from './upload.ts';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Env = { Variables: { businessId: string; userId: string } };
const rows = async (db: pg.PoolClient, sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows as any[];
const one = async (db: pg.PoolClient, sql: string, values: unknown[] = []) => (await rows(db, sql, values))[0];
const today = () => new Date().toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/** How the sales in a stretch of time were paid. Cash is what was kept, not what was handed over. */
const METHODS = `SELECT
    coalesce(sum(total_pesewas), 0)::int AS total,
    coalesce(sum((SELECT sum(amount_pesewas) FROM payment p WHERE p.sale_id = s.id AND p.method = 'momo')), 0)::int AS momo,
    coalesce(sum((SELECT sum(amount_pesewas) FROM payment p WHERE p.sale_id = s.id AND p.method = 'card')), 0)::int AS card,
    coalesce(sum((SELECT sum(amount_pesewas) FROM payment p WHERE p.sale_id = s.id AND p.method = 'credit')), 0)::int AS credit
  FROM sale s WHERE device_time >= $1::date AND device_time < $2::date`;

/** Profit is only known for what has a cost: the latest one entered on a delivery. */
const PROFIT = `WITH cost AS (
    SELECT DISTINCT ON (l.product_id) l.product_id, l.cost_pesewas FROM stock_doc_line l JOIN stock_doc d ON d.id = l.doc_id
    WHERE l.cost_pesewas IS NOT NULL ORDER BY l.product_id, d.device_time DESC),
  moved AS (
    SELECT l.product_id, l.base_pesewas AS base, l.qty * l.pieces AS pieces, l.qty * l.pieces AS spent
      FROM sale_line l JOIN sale s ON s.id = l.sale_id WHERE s.device_time >= $1::date AND s.device_time < $2::date
    UNION ALL SELECT l.product_id, -r.base_pesewas, -r.qty * l.pieces, CASE WHEN r.restock THEN -r.qty * l.pieces ELSE 0 END
      FROM sale_return_line r JOIN sale_return h ON h.id = r.return_id JOIN sale_line l ON l.id = r.sale_line_id
      WHERE h.device_time >= $1::date AND h.device_time < $2::date)
  SELECT coalesce(sum(base - spent * c.cost_pesewas) FILTER (WHERE c.cost_pesewas IS NOT NULL), 0)::int AS profit,
    coalesce(sum(base) FILTER (WHERE c.cost_pesewas IS NOT NULL), 0)::int AS known,
    coalesce(sum(base) FILTER (WHERE c.cost_pesewas IS NULL), 0)::int AS unknown
  FROM moved LEFT JOIN cost c USING (product_id)`;

/** MoMo money the owner has not yet matched against their own statement. */
const TO_CHECK = `SELECT * FROM (
    SELECT p.id, 'sale' AS kind, p.amount_pesewas::int AS amount, p.reference, s.receipt_no AS "receiptNo", k.name AS who, s.device_time AS at
      FROM payment p JOIN sale s ON s.id = p.sale_id LEFT JOIN staff k ON k.id = s.staff_id WHERE p.method = 'momo' AND NOT p.confirmed
    UNION ALL SELECT d.id, 'repayment', d.amount_pesewas::int, d.reference, c.name, k.name, d.device_time
      FROM debt_entry d JOIN customer c ON c.id = d.customer_id LEFT JOIN staff k ON k.id = d.staff_id WHERE d.method = 'momo'
    UNION ALL SELECT m.id, 'orphan', m.amount_pesewas::int, m.phone, NULL, NULL, m.updated_at FROM momo_charge m
      WHERE m.status = 'paid' AND m.updated_at < now() - interval '5 minutes' AND NOT EXISTS (SELECT 1 FROM payment p WHERE p.reference = m.id::text)
  ) x WHERE NOT EXISTS (SELECT 1 FROM momo_decision d WHERE d.ref_id = x.id) ORDER BY at DESC LIMIT 100`;

async function customers(db: pg.PoolClient) {
  const all = await rows(db, 'SELECT id, name, phone, limit_pesewas::int AS "limit", days FROM customer ORDER BY name');
  const entries = await rows(db, `SELECT customer_id, at, amount_pesewas FROM (${DEBT}) d`);
  return all.map(c => ({ ...c, ...debtState(entries.filter(e => e.customer_id === c.id).map(e => ({ at: e.at.toISOString(), amount_pesewas: e.amount_pesewas })), c.days, today()) }));
}

async function report(db: pg.PoolClient, from: string, to: string) {
  const range = [from, addDays(to, 1)];
  const methods = await one(db, METHODS, range);
  const unit = from === to ? 'hour' : 'day';
  return {
    from, to, total: methods.total,
    methods: { ...methods, cash: methods.total - methods.momo - methods.card - methods.credit },
    returned: (await one(db, `SELECT coalesce(sum(refund_pesewas), 0)::int AS n FROM sale_return WHERE device_time >= $1::date AND device_time < $2::date`, range)).n,
    series: await rows(db,
      `SELECT to_char(g.t, 'YYYY-MM-DD"T"HH24') AS at, coalesce((SELECT sum(total_pesewas) FROM sale
           WHERE (device_time AT TIME ZONE 'UTC') >= g.t AND (device_time AT TIME ZONE 'UTC') < g.t + interval '1 ${unit}'), 0)::int AS total
       FROM generate_series($1::date::timestamp, $2::date::timestamp - interval '1 ${unit}', interval '1 ${unit}') g(t) ORDER BY 1`, range),
    best: await rows(db,
      `SELECT p.name, p.photo, sum(l.line_total_pesewas)::int AS total, sum(l.qty * l.pieces)::int AS pieces
       FROM sale_line l JOIN sale s ON s.id = l.sale_id JOIN product p ON p.id = l.product_id
       WHERE s.device_time >= $1::date AND s.device_time < $2::date GROUP BY p.id ORDER BY total DESC LIMIT 5`, range),
    // on the shelf and not moving
    slow: await rows(db,
      `SELECT * FROM (SELECT p.name, p.photo,
           (SELECT coalesce(sum(qty), 0) FROM stock_movement WHERE product_id = p.id)::int AS have,
           (SELECT max(at) FROM stock_movement WHERE product_id = p.id AND kind = 'sale') AS "lastSold"
         FROM product p WHERE p.active) x
       WHERE have > 0 AND ("lastSold" IS NULL OR "lastSold" < now() - interval '7 days') ORDER BY "lastSold" NULLS FIRST, name LIMIT 5`),
    cashiers: await rows(db,
      `SELECT k.name,
         coalesce((SELECT sum(total_pesewas) FROM sale WHERE staff_id = k.id AND device_time >= $1::date AND device_time < $2::date), 0)::int AS sales,
         (SELECT count(*) FROM sale_return WHERE staff_id = k.id AND device_time >= $1::date AND device_time < $2::date)::int AS returns,
         coalesce((SELECT sum(greatest(c.expected_pesewas - c.counted_pesewas, 0)) FROM shift_close c JOIN shift h ON h.id = c.shift_id
           WHERE h.staff_id = k.id AND c.device_time >= $1::date AND c.device_time < $2::date), 0)::int AS short
       FROM staff k WHERE k.role <> 'stock_keeper' ORDER BY sales DESC, k.name`, range),
    tax: await one(db,
      `SELECT sum(base)::int AS base, sum(vat)::int AS vat, sum(nhil)::int AS nhil, sum(getfund)::int AS getfund FROM (
         SELECT 0 AS base, 0 AS vat, 0 AS nhil, 0 AS getfund
         UNION ALL SELECT base_pesewas, vat_pesewas, nhil_pesewas, getfund_pesewas FROM sale WHERE vat_registered AND device_time >= $1::date AND device_time < $2::date
         UNION ALL SELECT -l.base_pesewas, -l.vat_pesewas, -l.nhil_pesewas, -l.getfund_pesewas FROM sale_return_line l
           JOIN sale_return r ON r.id = l.return_id JOIN sale s ON s.id = r.sale_id WHERE s.vat_registered AND r.device_time >= $1::date AND r.device_time < $2::date
       ) x`, range),
  };
}

/** The dates asked for, or the last seven days. A year at most. */
function range(c: any): [string, string] {
  const ok = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v));
  const to = ok(c.req.query('to')) ? c.req.query('to')! : today();
  const from = ok(c.req.query('from')) ? c.req.query('from')! : addDays(to, -6);
  return from > to || from < addDays(to, -366) ? [addDays(to, -6), to] : [from, to];
}

export function moneyRoutes(routes: Hono<Env>, pools: Pools, ownerOnly: MiddlewareHandler<Env>) {
  const run = async (c: any, work: (db: pg.PoolClient) => Promise<object>) => c.json(await asBusiness(pools.app, c.var.businessId, work));
  const audit = (db: pg.PoolClient, c: any, action: string) =>
    db.query('INSERT INTO audit_event (business_id, user_id, action) VALUES ($1,$2,$3)', [c.var.businessId, c.var.userId, action]);

  routes.get('/today', ownerOnly, c => run(c, async db => {
    const day = today(), r = await report(db, day, day);
    const lastWeek = (await one(db, `SELECT coalesce(sum(total_pesewas), 0)::int AS n FROM sale
      WHERE device_time >= $1::date AND device_time <= now() - interval '7 days'`, [addDays(day, -7)])).n;
    const drawers = await rows(db,
      `SELECT t.code AS till, k.name AS who,
         (s.float_pesewas
           + coalesce((SELECT sum(total_pesewas) FROM sale WHERE shift_id = s.id), 0)
           - coalesce((SELECT sum(p.amount_pesewas) FROM payment p JOIN sale x ON x.id = p.sale_id WHERE x.shift_id = s.id AND p.method <> 'cash'), 0)
           - coalesce((SELECT sum(refund_pesewas - credit_pesewas) FROM sale_return WHERE shift_id = s.id), 0)
           + coalesce((SELECT sum(amount_pesewas) FROM debt_entry WHERE shift_id = s.id AND method = 'cash'), 0)
           + coalesce((SELECT sum(CASE direction WHEN 'in' THEN amount_pesewas ELSE -amount_pesewas END) FROM cash_movement WHERE shift_id = s.id), 0))::int AS expected
       FROM till t LEFT JOIN LATERAL (SELECT * FROM shift h WHERE h.till_id = t.id AND NOT EXISTS (SELECT 1 FROM shift_close c WHERE c.shift_id = h.id)
         ORDER BY h.device_time DESC LIMIT 1) s ON true LEFT JOIN staff k ON k.id = s.staff_id ORDER BY t.code`);
    const stock = await rows(db,
      `SELECT p.name, p.low_at AS "lowAt", coalesce((SELECT sum(qty) FROM stock_movement WHERE product_id = p.id), 0)::int AS have,
         EXISTS (SELECT 1 FROM stock_doc_line l JOIN stock_doc d ON d.id = l.doc_id LEFT JOIN stock_count_decision k ON k.doc_id = d.id
           WHERE l.product_id = p.id AND (d.kind IN ('delivery', 'adjust') OR k.decision = 'corrected')) AS counted
       FROM product p WHERE p.active ORDER BY p.name`);
    return {
      ...r, lastWeek, drawers,
      profit: await one(db, PROFIT, [day, addDays(day, 1)]),
      momo: await rows(db, TO_CHECK),
      counts: (await one(db, `SELECT count(*)::int AS n FROM stock_doc d WHERE d.kind = 'count' AND NOT EXISTS (SELECT 1 FROM stock_count_decision k WHERE k.doc_id = d.id)`)).n,
      low: stock.filter(p => ['low', 'out'].includes(stockStatus(p.have, p.lowAt, p.counted))).map(p => p.name),
      lastReturn: await one(db, `SELECT r.refund_pesewas::int AS amount, k.name AS who, m.name AS "approvedBy", r.device_time AS at
        FROM sale_return r LEFT JOIN staff k ON k.id = r.staff_id LEFT JOIN staff m ON m.id = r.approved_by WHERE r.device_time >= $1::date ORDER BY r.device_time DESC LIMIT 1`, [day]) ?? null,
    };
  }));

  routes.get('/reports', ownerOnly, c => run(c, db => report(db, ...range(c))));

  routes.get('/reports.csv', ownerOnly, async c => {
    const [from, to] = range(c);
    const sales = await asBusiness(pools.app, c.var.businessId, db => rows(db,
      `SELECT s.device_time, s.receipt_no, k.name AS cashier, total_pesewas, base_pesewas, vat_pesewas, nhil_pesewas, getfund_pesewas, discount_pesewas,
         ${['momo', 'card', 'credit'].map(m => `coalesce((SELECT sum(amount_pesewas) FROM payment p WHERE p.sale_id = s.id AND p.method = '${m}'), 0) AS ${m}`).join()}
       FROM sale s LEFT JOIN staff k ON k.id = s.staff_id WHERE s.device_time >= $1::date AND s.device_time < $2::date ORDER BY s.device_time`, [from, addDays(to, 1)]));
    const ghs = (p: unknown) => (Number(p) / 100).toFixed(2);
    // a spreadsheet would run a name that starts like a formula
    const text = (v: unknown) => { const s = String(v ?? ''); return `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; };
    const lines = sales.map(s => [s.device_time.toISOString(), s.receipt_no, text(s.cashier),
      ...[s.total_pesewas, s.base_pesewas, s.vat_pesewas, s.nhil_pesewas, s.getfund_pesewas, s.discount_pesewas,
        s.total_pesewas - s.momo - s.card - s.credit, s.momo, s.card, s.credit].map(ghs)].join());
    c.header('content-type', 'text/csv; charset=utf-8');
    c.header('content-disposition', `attachment; filename="sales-${from}-to-${to}.csv"`);
    return c.body(['Time,Receipt,Cashier,Total,Before tax,VAT,NHIL,GETFund,Discount,Cash,MoMo,Card,Credit', ...lines, ''].join('\r\n'));
  });

  routes.get('/credit', ownerOnly, c => run(c, async db => ({ customers: await customers(db) })));

  routes.get('/credit/:id', ownerOnly, async c => {
    const id = c.req.param('id');
    const found = UUID.test(id) && await asBusiness(pools.app, c.var.businessId, async db => {
      const customer = (await customers(db)).find(x => x.id === id);
      return customer && {
        customer,
        history: await rows(db,
          `SELECT * FROM (
             SELECT s.device_time AS at, 'bought' AS kind, p.amount_pesewas::int AS amount, s.receipt_no AS note, k.name AS who
               FROM sale s JOIN payment p ON p.sale_id = s.id AND p.method = 'credit' LEFT JOIN staff k ON k.id = s.staff_id WHERE s.customer_id = $1
             UNION ALL SELECT r.device_time, 'returned', r.credit_pesewas::int, r.return_no, k.name
               FROM sale_return r JOIN sale s ON s.id = r.sale_id LEFT JOIN staff k ON k.id = r.staff_id WHERE s.customer_id = $1 AND r.credit_pesewas > 0
             UNION ALL SELECT d.device_time, d.kind, d.amount_pesewas::int, d.method, k.name FROM debt_entry d LEFT JOIN staff k ON k.id = d.staff_id WHERE d.customer_id = $1
           ) x ORDER BY at DESC LIMIT 100`, [id]),
      };
    });
    return found ? c.json(found) : c.json({ error: 'no such customer' }, 404);
  });

  /** Adds a customer, with what their notebook page says, or changes their limit. */
  async function saveCustomer(c: any, id: string | null) {
    const b = await c.req.json() as Record<string, any>;
    const money = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= 100_000_000;
    const name = String(b.name ?? '').trim(), phone = String(b.phone ?? '').trim().slice(0, 20);
    if (!money(b.limit) || !Number.isInteger(b.days) || b.days < 1 || b.days > 365
      || (!id && (!UUID.test(b.id ?? '') || !name || name.length > 40 || !money(b.opening ?? 0)))) {
      return c.json({ error: 'A customer needs a name, a limit and the days they have to pay.' }, 400);
    }
    const done = await asBusiness(pools.app, c.var.businessId, async db => {
      if (id) {
        const r = await db.query('UPDATE customer SET limit_pesewas = $2, days = $3 WHERE id = $1 RETURNING name', [id, b.limit, b.days]);
        if (r.rowCount) await audit(db, c, `credit limit for ${r.rows[0].name} set to GH₵${(b.limit / 100).toFixed(2)}`);
        return r.rowCount;
      }
      const r = await db.query('INSERT INTO customer (id, business_id, name, phone, limit_pesewas, days) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING',
        [b.id, c.var.businessId, name, momoNumber(phone) ?? phone, b.limit, b.days]);
      if (r.rowCount) {
        if (b.opening) await db.query(`INSERT INTO debt_entry (id, business_id, customer_id, kind, amount_pesewas, user_id, device_time) VALUES (gen_random_uuid(),$1,$2,'opening',$3,$4,now())`,
          [c.var.businessId, b.id, b.opening, c.var.userId]);
        await audit(db, c, `customer added: ${name}`);
      }
      return 1;
    });
    return done ? c.json({}) : c.json({ error: 'no such customer' }, 404);
  }
  routes.post('/credit', ownerOnly, c => saveCustomer(c, null));
  routes.post('/credit/:id', ownerOnly, c => {
    const id = c.req.param('id');
    return UUID.test(id) ? saveCustomer(c, id) : c.json({ error: 'no such customer' }, 404);
  });

  routes.get('/momo', ownerOnly, c => run(c, async db => ({
    check: await rows(db, TO_CHECK),
    confirmed: await rows(db, `SELECT p.id, p.amount_pesewas::int AS amount, s.receipt_no AS "receiptNo", m.network, s.device_time AS at
      FROM payment p JOIN sale s ON s.id = p.sale_id JOIN momo_charge m ON m.id::text = p.reference
      WHERE p.confirmed AND s.device_time >= $1::date ORDER BY s.device_time DESC`, [today()]),
  })));

  routes.post('/momo/:id', ownerOnly, async c => {
    const id = c.req.param('id');
    const { decision } = await c.req.json<{ decision?: string }>();
    if (!UUID.test(id) || !['found', 'missing', 'refunded'].includes(decision ?? '')) return c.json({ error: 'bad request' }, 400);
    const ok = await asBusiness(pools.app, c.var.businessId, async db => {
      const item = (await rows(db, TO_CHECK)).find(x => x.id === id);
      if (!item || (decision === 'refunded') !== (item.kind === 'orphan')) return false;
      const r = await db.query('INSERT INTO momo_decision (business_id, ref_id, decision, user_id) VALUES ($1,$2,$3,$4) ON CONFLICT (ref_id) DO NOTHING',
        [c.var.businessId, id, decision, c.var.userId]);
      if (r.rowCount) await audit(db, c, `MoMo GH₵${(item.amount / 100).toFixed(2)} marked ${decision === 'missing' ? 'not there' : decision}`);
      return true;
    });
    return ok ? c.json({}) : c.json({ error: 'That one has already been dealt with.' }, 409);
  });

  routes.get('/paystack', ownerOnly, c => run(c, async db => ({
    last4: (await one(db, 'SELECT last4 FROM payment_account'))?.last4 ?? null, webhook: `/paystack/webhook/${c.var.businessId}`,
  })));

  /** The key is tried once, stored encrypted and never sent back. */
  routes.post('/paystack', ownerOnly, async c => {
    const { secret } = await c.req.json<{ secret?: unknown }>();
    if (typeof secret !== 'string' || !/^sk_test_[A-Za-z0-9]{8,100}$/.test(secret.trim())) {
      return c.json({ error: 'Paste the secret key that starts with sk_test_. Live keys are not accepted yet.' }, 400);
    }
    const key = secret.trim();
    const tried = await paystack(key, '/transaction?perPage=1');
    if (!tried) return c.json({ error: 'Paystack did not answer. Try again.' }, 502);
    if (!tried.ok) return c.json({ error: 'Paystack refused that key.' }, 400);
    await asBusiness(pools.app, c.var.businessId, async db => {
      await db.query(`INSERT INTO payment_account (business_id, secret_enc, last4) VALUES ($1,$2,$3)
        ON CONFLICT (business_id) DO UPDATE SET secret_enc = excluded.secret_enc, last4 = excluded.last4, updated_at = now()`,
        [c.var.businessId, seal(key), key.slice(-4)]);
      await audit(db, c, 'Paystack key saved');
    });
    return c.json({ last4: key.slice(-4) });
  });
}
