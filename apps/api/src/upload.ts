// Applies one till transaction (a sale and its lines) exactly once.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { saleProblem, settle, type LineRecord, type Payment, type SaleRecord, type TaxRate } from '@counter/domain';
import { asBusiness } from './database.ts';

export type Op = { op: string; table: string; id: string; data?: Record<string, any> };
export type Who = { businessId: string; tillId: string; tillCode: string };
export type Result = { status: 'applied' | 'duplicate' | 'rejected'; reason?: string };

class Rejected extends Error {}

const SALE = ['total_pesewas', 'base_pesewas', 'discount_pesewas', 'nhil_pesewas', 'getfund_pesewas', 'vat_pesewas',
  'vat_registered', 'prices_include_tax'] as const;
const LINE = ['line_no', 'tax_class', 'qty', 'unit_price_pesewas', 'line_discount_pesewas', 'sale_discount_pesewas',
  'base_pesewas', 'nhil_pesewas', 'getfund_pesewas', 'vat_pesewas', 'line_total_pesewas'] as const;

type Sale = SaleRecord & { id: string; receipt_no: string; device_time: string };
type Line = LineRecord & { id: string; product_id: string; name: string; size_id: string | null; pieces: number };
type Paid = Payment & { id: string };

export async function applyTransaction(pool: pg.Pool, who: Who, ops: Op[]): Promise<Result> {
  const sales = ops.filter(o => o.table === 'sale');
  const saleId = sales[0]?.id ?? ops[0]!.id;
  try {
    return await asBusiness(pool, who.businessId, async db => {
      // two copies of the same upload arriving together queue up here
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [who.businessId + saleId]);
      return write(db, who, ops);
    });
  } catch (e: any) {
    // Only bad data is rejected. Anything else (database down, a bug) is thrown so the till keeps the sale and retries.
    const badData = e instanceof Rejected || /^(22|23)/.test(e.code ?? '');
    if (!badData) throw e;
    const reason = e instanceof Rejected ? e.message : `database refused it: ${e.constraint ?? e.code}`;
    const payload = JSON.stringify(ops);
    await asBusiness(pool, who.businessId, db => db.query(
      `INSERT INTO rejected_write (business_id, till_id, sale_id, receipt_no, reason, payload, payload_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (business_id, sale_id, payload_hash) DO NOTHING`,
      [who.businessId, who.tillId, saleId, sales[0]?.data?.receipt_no ?? null, reason, payload,
       createHash('sha256').update(payload).digest('hex')]));
    return { status: 'rejected', reason };
  }
}

// The till's database has no true or false, only 1 and 0.
const flag = (v: unknown) => v === 1 || v === true;

async function write(db: pg.PoolClient, who: Who, ops: Op[]): Promise<Result> {
  const sales = ops.filter(o => o.table === 'sale');
  const lineOps = ops.filter(o => o.table === 'sale_line');
  if (ops.some(o => o.op !== 'PUT')) throw new Rejected('a till cannot change or delete records');
  const payOps = ops.filter(o => o.table === 'payment');
  if (sales.length !== 1 || lineOps.length + payOps.length !== ops.length - 1) throw new Rejected('expected one sale, its lines and its payment');
  const data = sales[0]!.data ?? {};
  const sale = { ...data, id: sales[0]!.id, vat_registered: flag(data.vat_registered), prices_include_tax: flag(data.prices_include_tax) } as Sale;
  if (data.till_id !== who.tillId) throw new Rejected('sale belongs to another till');
  if (!String(sale.receipt_no).startsWith(who.tillCode + '-')) throw new Rejected('receipt number belongs to another till');
  if (lineOps.some(o => o.data?.sale_id !== sale.id)) throw new Rejected('line belongs to another sale');
  const lines = lineOps.map(o => ({ ...o.data, id: o.id, size_id: o.data?.size_id ?? null, pieces: o.data?.pieces ?? 1 }) as Line).sort((a, b) => a.line_no - b.line_no);
  if (payOps.some(o => o.data?.sale_id !== sale.id)) throw new Rejected('payment belongs to another sale');
  const payments = payOps.map(o => ({ ...o.data, id: o.id }) as Paid);
  const flags = await check(db, who, sale, lines);
  checkPaid(sale, payments);

  const till = await db.query('SELECT branch_id FROM till WHERE id = $1', [who.tillId]);
  if (!till.rowCount) throw new Rejected('unknown till');
  const inserted = await db.query(
    `INSERT INTO sale (id, business_id, branch_id, till_id, receipt_no, device_time, ${SALE.join()})
     VALUES (${params(6 + SALE.length)}) ON CONFLICT (id) DO NOTHING`,
    [sale.id, who.businessId, till.rows[0].branch_id, who.tillId, sale.receipt_no, sale.device_time, ...SALE.map(k => sale[k])]);
  if (!inserted.rowCount) {
    if (await sameAsStored(db, who, sale, lines, payments)) return { status: 'duplicate' };
    throw new Rejected('a different sale already has this id');
  }
  for (const x of lines) {
    await db.query(
      `INSERT INTO sale_line (id, business_id, sale_id, product_id, name, size_id, pieces, ${LINE.join()}) VALUES (${params(7 + LINE.length)})`,
      [x.id, who.businessId, sale.id, x.product_id, x.name, x.size_id, x.pieces, ...LINE.map(k => x[k])]);
    await db.query(
      `INSERT INTO stock_movement (business_id, product_id, qty, kind, sale_line_id) VALUES ($1,$2,$3,'sale',$4)`,
      [who.businessId, x.product_id, -x.qty * x.pieces, x.id]); // stock is counted in pieces
  }
  for (const x of payments) {
    await db.query('INSERT INTO payment (id, business_id, sale_id, method, amount_pesewas) VALUES ($1,$2,$3,$4,$5)',
      [x.id, who.businessId, sale.id, x.method, x.amount_pesewas]);
  }
  for (const reason of flags) {
    await db.query('INSERT INTO sale_flag (business_id, sale_id, reason) VALUES ($1,$2,$3)', [who.businessId, sale.id, reason]);
  }
  return { status: 'applied' };
}

const params = (n: number) => Array.from({ length: n }, (_, i) => `$${i + 1}`).join();

function checkPaid(sale: Sale, payments: Paid[]) {
  if (payments.some(p => p.method !== 'cash')) throw new Rejected('only cash can be taken so far');
  let owing: number;
  try {
    owing = settle(sale.total_pesewas, payments).owing_pesewas;
  } catch (e) {
    if (e instanceof RangeError) throw new Rejected(e.message);
    throw e;
  }
  if (!payments.length || owing) throw new Rejected('payment does not cover the sale');
}

/**
 * Figures that do not add up are refused. A sale that adds up but disagrees with the server's
 * catalogue or rates has still happened (the till may have been offline), so it is kept and
 * what differs is returned for a manager.
 */
async function check(db: pg.PoolClient, who: Who, sale: Sale, lines: Line[]): Promise<string[]> {
  const rates: TaxRate[] = (await db.query('SELECT tax_class, code, bps, starts_on::text AS "from" FROM tax_rate')).rows;
  const date = new Date(sale.device_time);
  if (Number.isNaN(date.getTime())) throw new Rejected('sale has no valid time');
  const day = date.toISOString().slice(0, 10);
  const flags: string[] = [];

  const problem = saleProblem(sale, lines, day, rates);
  if (problem) {
    const earlier = [...new Set(rates.map(r => r.from))].filter(from => from < day);
    if (!earlier.some(d => !saleProblem(sale, lines, d, rates))) throw new Rejected(problem);
    flags.push('taxed at an earlier rate');
  }

  const business = (await db.query('SELECT vat_registered, prices_include_tax FROM business WHERE id = $1', [who.businessId])).rows[0];
  if (sale.vat_registered !== business.vat_registered || sale.prices_include_tax !== business.prices_include_tax) {
    flags.push("VAT settings differ from the business's");
  }
  for (const l of lines) {
    // only this business's products can be found
    const p = (await db.query('SELECT price_pesewas, tax_class FROM product WHERE id = $1', [l.product_id])).rows[0];
    if (!p) throw new Rejected('unknown product');
    if (l.size_id) {
      const size = (await db.query('SELECT price_pesewas, pieces FROM product_size WHERE id = $1 AND product_id = $2', [l.size_id, l.product_id])).rows[0];
      if (!size) throw new Rejected('unknown size');
      p.price_pesewas = size.price_pesewas;
      if (size.pieces !== l.pieces) flags.push(`line ${l.line_no}: pieces in this size differ from the catalogue`);
    } else if (l.pieces !== 1) throw new Rejected('only a larger size holds more than one piece');
    if (Number(p.price_pesewas) !== l.unit_price_pesewas) flags.push(`line ${l.line_no}: price differs from the catalogue`);
    if (p.tax_class !== l.tax_class) flags.push(`line ${l.line_no}: tax class differs from the catalogue`);
  }
  return flags;
}

async function sameAsStored(db: pg.PoolClient, who: Who, sale: Sale, lines: Line[], payments: Paid[]) {
  // bigint comes back as text, so everything is compared as text
  const key = (row: any, fields: readonly string[]) => fields.map(k => String(row[k])).join('|');
  const head = (await db.query(`SELECT till_id, receipt_no, ${SALE.join()} FROM sale WHERE id = $1`, [sale.id])).rows[0];
  const headFields = ['till_id', 'receipt_no', ...SALE];
  if (!head || key(head, headFields) !== key({ ...sale, till_id: who.tillId }, headFields)) return false;
  const stored = (await db.query(`SELECT id, product_id, size_id, pieces, ${LINE.join()} FROM sale_line WHERE sale_id = $1`, [sale.id])).rows;
  const lineFields = ['id', 'product_id', 'size_id', 'pieces', ...LINE];
  const paid = (await db.query('SELECT id, method, amount_pesewas FROM payment WHERE sale_id = $1', [sale.id])).rows;
  const same = (a: object[], b: object[], fields: readonly string[]) => a.map(r => key(r, fields)).sort().join() === b.map(r => key(r, fields)).sort().join();
  return same(stored, lines, lineFields) && same(paid, payments, ['id', 'method', 'amount_pesewas']);
}
