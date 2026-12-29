// Applies one till transaction (a sale and its lines) exactly once.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { saleProblem } from '@counter/domain';

export type Op = { op: string; table: string; id: string; data?: Record<string, any> };
export type Who = { businessId: string; tillId: string; tillCode: string };
export type Result = { status: 'applied' | 'duplicate' | 'rejected'; reason?: string };

class Rejected extends Error {}

export async function applyTransaction(pool: pg.Pool, who: Who, ops: Op[]): Promise<Result> {
  const sales = ops.filter(o => o.table === 'sale');
  const saleId = sales[0]?.id ?? ops[0]!.id;
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // two copies of the same upload arriving together queue up here
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [who.businessId + saleId]);
    const result = await write(db, who, ops);
    await db.query('COMMIT');
    return result;
  } catch (e: any) {
    await db.query('ROLLBACK');
    // Only bad data is rejected. Anything else (database down, a bug) is thrown so the till keeps the sale and retries.
    const badData = e instanceof Rejected || /^(22|23)/.test(e.code ?? '');
    if (!badData) throw e;
    const reason = e instanceof Rejected ? e.message : `database refused it: ${e.constraint ?? e.code}`;
    const payload = JSON.stringify(ops);
    await db.query(
      `INSERT INTO rejected_write (business_id, till_id, sale_id, receipt_no, reason, payload, payload_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (business_id, sale_id, payload_hash) DO NOTHING`,
      [who.businessId, who.tillId, saleId, sales[0]?.data?.receipt_no ?? null, reason, payload,
       createHash('sha256').update(payload).digest('hex')]);
    return { status: 'rejected', reason };
  } finally {
    db.release();
  }
}

async function write(db: pg.PoolClient, who: Who, ops: Op[]): Promise<Result> {
  const sales = ops.filter(o => o.table === 'sale');
  const lines = ops.filter(o => o.table === 'sale_line');
  if (ops.some(o => o.op !== 'PUT')) throw new Rejected('a till cannot change or delete records');
  if (sales.length !== 1 || lines.length !== ops.length - 1) throw new Rejected('expected one sale and its lines');
  const sale = sales[0]!, s = sale.data ?? {};
  const l = lines.map(o => ({ id: o.id, ...(o.data as any) }));
  if (s.till_id !== who.tillId) throw new Rejected('sale belongs to another till');
  if (!String(s.receipt_no).startsWith(who.tillCode + '-')) throw new Rejected('receipt number belongs to another till');
  if (l.some(x => x.sale_id !== sale.id)) throw new Rejected('line belongs to another sale');
  const problem = saleProblem(s as any, l);
  if (problem) throw new Rejected(problem);

  const inserted = await db.query(
    `INSERT INTO sale (id, business_id, till_id, receipt_no, total_pesewas, device_time)
     VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (id) DO NOTHING`,
    [sale.id, who.businessId, who.tillId, s.receipt_no, s.total_pesewas, s.device_time]);
  if (!inserted.rowCount) {
    if (await sameAsStored(db, who, sale.id, s, l)) return { status: 'duplicate' };
    throw new Rejected('a different sale already has this id');
  }
  for (const x of l) {
    // the product must belong to this business
    const added = await db.query(
      `INSERT INTO sale_line (id, business_id, sale_id, product_id, name, qty, unit_price_pesewas, line_total_pesewas)
       SELECT $1,$2,$3,p.id,$5,$6,$7,$8 FROM product p WHERE p.id = $4 AND p.business_id = $2`,
      [x.id, who.businessId, sale.id, x.product_id, x.name, x.qty, x.unit_price_pesewas, x.line_total_pesewas]);
    if (!added.rowCount) throw new Rejected('unknown product');
    await db.query(
      `INSERT INTO stock_movement (business_id, product_id, qty, kind, sale_line_id) VALUES ($1,$2,$3,'sale',$4)`,
      [who.businessId, x.product_id, -x.qty, x.id]);
  }
  return { status: 'applied' };
}

async function sameAsStored(db: pg.PoolClient, who: Who, id: string, s: any, lines: any[]) {
  const head = await db.query(
    'SELECT 1 FROM sale WHERE id=$1 AND business_id=$2 AND till_id=$3 AND receipt_no=$4 AND total_pesewas=$5',
    [id, who.businessId, who.tillId, s.receipt_no, s.total_pesewas]);
  if (!head.rowCount) return false;
  const stored = await db.query('SELECT id, product_id, qty, unit_price_pesewas FROM sale_line WHERE sale_id=$1', [id]);
  const key = (x: any) => [x.id, x.product_id, Number(x.qty), Number(x.unit_price_pesewas)].join('|');
  return stored.rows.map(key).sort().join() === lines.map(key).sort().join();
}
