// Applies one till transaction (a sale and its lines) exactly once.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import { creditCheck, debtState, refundFor, returnProblem, saleProblem, sellsAtTill, settle, splitRefund, type LineRecord, type Payment, type SaleRecord, type TaxRate } from '@counter/domain';
import { asBusiness } from './database.ts';

export type Op = { op: string; table: string; id: string; data?: Record<string, any> };
export type Who = { businessId: string; tillId: string; tillCode: string };
export type Result = { status: 'applied' | 'duplicate' | 'rejected'; reason?: string };

class Rejected extends Error {}

const SALE = ['total_pesewas', 'base_pesewas', 'discount_pesewas', 'nhil_pesewas', 'getfund_pesewas', 'vat_pesewas',
  'vat_registered', 'prices_include_tax'] as const;
const LINE = ['line_no', 'tax_class', 'qty', 'unit_price_pesewas', 'line_discount_pesewas', 'sale_discount_pesewas',
  'base_pesewas', 'nhil_pesewas', 'getfund_pesewas', 'vat_pesewas', 'line_total_pesewas'] as const;

type Sale = SaleRecord & { id: string; receipt_no: string; device_time: string; staff_id?: string | null; shift_id?: string | null; approved_by?: string | null; customer_id?: string | null };
type Line = LineRecord & { id: string; product_id: string; name: string; size_id: string | null; pieces: number };
type Paid = Payment & { id: string; reference: string | null };

export async function applyTransaction(pool: pg.Pool, who: Who, ops: Op[]): Promise<Result> {
  const sales = ops.filter(o => o.table === 'sale');
  const saleId = sales[0]?.id ?? ops[0]!.id;
  const drawer = ops.every(o => Object.hasOwn(DRAWER, o.table));
  try {
    return await asBusiness(pool, who.businessId, async db => {
      // two copies of the same upload arriving together queue up here
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [who.businessId + saleId]);
      if (ops.some(o => o.table === 'sale_return')) return writeReturn(db, who, ops);
      if (ops.some(o => o.table === 'stock_doc')) return writeStock(db, who, ops);
      return drawer ? record(db, who, ops) : write(db, who, ops);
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
      [who.businessId, who.tillId, saleId, sales[0]?.data?.receipt_no ?? ops.find(o => o.table === 'sale_return')?.data?.return_no ?? null, reason, payload,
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
  const payments = payOps.map(o => ({ ...o.data, id: o.id, reference: o.data?.reference ? String(o.data.reference).slice(0, 60) : null }) as Paid);
  const flags = await check(db, who, sale, lines);
  checkPaid(sale, payments);
  const onCredit = payments.find(p => p.method === 'credit');

  const till = await db.query('SELECT branch_id FROM till WHERE id = $1', [who.tillId]);
  if (!till.rowCount) throw new Rejected('unknown till');
  // a sale already here was checked when it arrived, and its own debt must not count against it
  const seen = (await db.query('SELECT 1 FROM sale WHERE id = $1', [sale.id])).rowCount;
  if (onCredit && !seen) flags.push(...await checkCredit(db, sale, onCredit.amount_pesewas));
  const inserted = await db.query(
    `INSERT INTO sale (id, business_id, branch_id, till_id, receipt_no, device_time, staff_id, shift_id, approved_by, customer_id, ${SALE.join()})
     VALUES (${params(10 + SALE.length)}) ON CONFLICT (id) DO NOTHING`,
    [sale.id, who.businessId, till.rows[0].branch_id, who.tillId, sale.receipt_no, sale.device_time,
      sale.staff_id ?? null, sale.shift_id ?? null, sale.approved_by ?? null, onCredit ? sale.customer_id : null, ...SALE.map(k => sale[k])]);
  if (!inserted.rowCount) {
    if (await sameAsStored(db, who, sale, lines, payments)) return { status: 'duplicate' };
    throw new Rejected('a different sale already has this id');
  }
  for (const x of lines) {
    await db.query(
      `INSERT INTO sale_line (id, business_id, sale_id, product_id, name, size_id, pieces, ${LINE.join()}) VALUES (${params(7 + LINE.length)})`,
      [x.id, who.businessId, sale.id, x.product_id, x.name, x.size_id, x.pieces, ...LINE.map(k => x[k])]);
    await db.query(
      `INSERT INTO stock_movement (business_id, product_id, qty, kind, sale_line_id, at) VALUES ($1,$2,$3,'sale',$4,$5)`,
      [who.businessId, x.product_id, -x.qty * x.pieces, x.id, sale.device_time]); // stock is counted in pieces
  }
  for (const x of payments) {
    // only the server can say a MoMo payment is confirmed, and one request pays for one sale:
    // two sales claiming the same request take turns, so the second sees the first
    if (x.method === 'momo') await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 3))', [who.businessId + x.reference]);
    const confirmed = x.method === 'momo' && !!(await db.query(
      `SELECT 1 FROM momo_charge c WHERE c.id::text = $1 AND c.status = 'paid' AND c.amount_pesewas = $2
         AND NOT EXISTS (SELECT 1 FROM payment p WHERE p.reference = c.id::text)`, [x.reference, x.amount_pesewas])).rowCount;
    if (x.method === 'momo' && !confirmed && UUID.test(x.reference ?? '')) flags.push('MoMo not confirmed by the provider');
    await db.query('INSERT INTO payment (id, business_id, sale_id, method, amount_pesewas, reference, confirmed) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [x.id, who.businessId, sale.id, x.method, x.amount_pesewas, x.reference, confirmed]);
  }
  for (const reason of flags) {
    await db.query('INSERT INTO sale_flag (business_id, sale_id, reason) VALUES ($1,$2,$3)', [who.businessId, sale.id, reason]);
  }
  return { status: 'applied' };
}

const RETURNED = ['amount_pesewas', 'base_pesewas', 'nhil_pesewas', 'getfund_pesewas', 'vat_pesewas'] as const;
const when = (v: unknown) => {
  if (Number.isNaN(new Date(String(v)).getTime())) throw new Rejected('record has no valid time');
  return String(v);
};
/** The one header of this kind, its lines, and nothing else. */
function parts(who: Who, ops: Op[], head: string, line: string, parent: string) {
  if (ops.some(o => o.op !== 'PUT')) throw new Rejected('a till cannot change or delete records');
  const heads = ops.filter(o => o.table === head), lines = ops.filter(o => o.table === line);
  if (heads.length !== 1 || !lines.length || lines.length !== ops.length - 1) throw new Rejected('expected one record and its lines');
  const data: Record<string, any> = { ...heads[0]!.data, id: heads[0]!.id };
  if (data.till_id !== who.tillId) throw new Rejected('record belongs to another till');
  if (lines.some(o => o.data?.[parent] !== data.id)) throw new Rejected('line belongs to another record');
  return { data, lines: lines.map(o => ({ ...o.data, id: o.id }) as Record<string, any>) };
}

/**
 * Goods brought back. The money has already left the drawer, so a return that should not have been
 * allowed is kept and flagged on the sale; one whose figures do not add up is refused.
 */
async function writeReturn(db: pg.PoolClient, who: Who, ops: Op[]): Promise<Result> {
  const { data, lines } = parts(who, ops, 'sale_return', 'sale_return_line', 'return_id');
  if (!String(data.return_no).startsWith(who.tillCode + '-R')) throw new Rejected('return number belongs to another till');
  const stored = (await db.query('SELECT return_no, refund_pesewas FROM sale_return WHERE id = $1', [data.id])).rows[0];
  if (stored) {
    if (stored.return_no === data.return_no && Number(stored.refund_pesewas) === data.refund_pesewas) return { status: 'duplicate' };
    throw new Rejected('a different return already has this id');
  }
  // returns of one sale take turns, so the same goods cannot come back twice
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [who.businessId + data.sale_id]);
  if (!(await db.query('SELECT 1 FROM sale WHERE id = $1', [data.sale_id])).rowCount) throw new Rejected('unknown sale');
  if (new Set(lines.map(l => l.sale_line_id)).size !== lines.length) throw new Rejected('a line is returned twice');

  const flags: string[] = [];
  const sold = [];
  let refund = 0;
  for (const l of lines) {
    const s = (await db.query(
      `SELECT product_id, pieces, qty, line_total_pesewas::int, base_pesewas::int, nhil_pesewas::int, getfund_pesewas::int, vat_pesewas::int,
         (SELECT coalesce(sum(qty), 0)::int FROM sale_return_line r WHERE r.sale_line_id = sale_line.id) AS returned
       FROM sale_line WHERE id = $1 AND sale_id = $2`, [l.sale_line_id, data.sale_id])).rows[0];
    if (!s) throw new Rejected('that line is not on this sale');
    const problem = returnProblem(s.qty, s.returned, l.qty);
    if (problem) throw new Rejected(problem);
    const matches = (before: number) => {
      const want = refundFor(s, before, l.qty);
      return RETURNED.every(k => want[k] === l[k]);
    };
    if (!matches(s.returned)) {
      // a till that had not heard of an earlier return rounds from a different start
      if (!Array.from({ length: s.qty - l.qty + 1 }, (_, i) => i).some(matches)) throw new Rejected('refund does not match what was sold');
      flags.push('return rounded without knowing of an earlier one');
    }
    refund += l.amount_pesewas;
    sold.push(s);
  }
  if (refund !== data.refund_pesewas) throw new Rejected('refund does not match its lines');

  // goods bought on credit come off the debt, not out of the drawer
  const bought = (await db.query(
    `SELECT s.customer_id, c.days,
       (SELECT coalesce(sum(amount_pesewas), 0)::int FROM payment WHERE sale_id = s.id AND method = 'credit')
       - (SELECT coalesce(sum(credit_pesewas), 0)::int FROM sale_return WHERE sale_id = s.id) AS left
     FROM sale s LEFT JOIN customer c ON c.id = s.customer_id WHERE s.id = $1`, [data.sale_id])).rows[0];
  const credit = data.credit_pesewas ?? 0;
  if (!Number.isInteger(credit) || credit < 0 || credit > Math.min(refund, bought.left)) throw new Rejected('more comes off the debt than was bought on credit');
  if (bought.customer_id) {
    const owes = (await debtOf(db, bought.customer_id, bought.days, new Date(when(data.device_time)))).owes_pesewas;
    if (credit < splitRefund(refund, bought.left, owes).credit_pesewas) flags.push('cash given back while the customer still owed for it');
  }

  const approver = (await db.query("SELECT 1 FROM staff WHERE id = $1 AND role = 'manager'", [data.approved_by ?? null])).rowCount;
  if (!approver) flags.push('return without a manager’s approval');
  const at = when(data.device_time);
  await db.query(
    `INSERT INTO sale_return (id, business_id, till_id, sale_id, return_no, reason, refund_pesewas, staff_id, shift_id, approved_by, device_time, credit_pesewas)
     VALUES (${params(12)})`,
    [data.id, who.businessId, who.tillId, data.sale_id, data.return_no, String(data.reason ?? '').slice(0, 80), refund,
      data.staff_id ?? null, data.shift_id ?? null, data.approved_by ?? null, at, credit]);
  for (const [i, l] of lines.entries()) {
    const restock = flag(l.restock);
    await db.query(`INSERT INTO sale_return_line (id, business_id, return_id, sale_line_id, qty, restock, ${RETURNED.join()}) VALUES (${params(6 + RETURNED.length)})`,
      [l.id, who.businessId, data.id, l.sale_line_id, l.qty, restock, ...RETURNED.map(k => l[k])]);
    if (restock) {
      await db.query(`INSERT INTO stock_movement (business_id, product_id, qty, kind, return_id, at) VALUES ($1,$2,$3,'return',$4,$5)`,
        [who.businessId, sold[i]!.product_id, l.qty * sold[i]!.pieces, data.id, at]);
    }
  }
  for (const reason of flags) await db.query('INSERT INTO sale_flag (business_id, sale_id, reason) VALUES ($1,$2,$3)', [who.businessId, data.sale_id, reason]);
  return { status: 'applied' };
}

/** A delivery, write-off or count from the stock keeper. A count moves nothing until the owner says. */
async function writeStock(db: pg.PoolClient, who: Who, ops: Op[]): Promise<Result> {
  const { data, lines } = parts(who, ops, 'stock_doc', 'stock_doc_line', 'doc_id');
  if (!['delivery', 'writeoff', 'count'].includes(data.kind)) throw new Rejected('a till cannot make that kind of record');
  if (lines.some(l => !Number.isInteger(l.qty) || l.qty < (data.kind === 'count' ? 0 : 1) || l.qty > 1_000_000)) throw new Rejected('quantity is not valid');
  if ((await db.query('SELECT 1 FROM stock_doc WHERE id = $1', [data.id])).rowCount) return { status: 'duplicate' };
  const at = when(data.device_time);
  const text = (v: unknown) => String(v ?? '').slice(0, 80);
  await db.query(
    `INSERT INTO stock_doc (id, business_id, kind, till_id, staff_id, supplier, note_no, reason, device_time) VALUES (${params(9)})`,
    [data.id, who.businessId, data.kind, who.tillId, data.staff_id ?? null, text(data.supplier), text(data.note_no), text(data.reason), at]);
  const sign = data.kind === 'delivery' ? 1 : data.kind === 'writeoff' ? -1 : 0;
  for (const l of lines) {
    await db.query('INSERT INTO stock_doc_line (id, business_id, doc_id, product_id, qty, expires) VALUES ($1,$2,$3,$4,$5,$6)',
      [l.id, who.businessId, data.id, l.product_id, l.qty, l.expires || null]);
    if (sign) {
      await db.query('INSERT INTO stock_movement (business_id, product_id, qty, kind, doc_id, at) VALUES ($1,$2,$3,$4,$5,$6)',
        [who.businessId, l.product_id, sign * l.qty, data.kind === 'delivery' ? 'receipt' : 'writeoff', data.id, at]);
    }
  }
  return { status: 'applied' };
}

const params = (n: number) => Array.from({ length: n }, (_, i) => `$${i + 1}`).join();

function checkPaid(sale: Sale, payments: Paid[]) {
  if (payments.some(p => !['cash', 'momo', 'card', 'credit'].includes(p.method))) throw new Rejected('unknown way of paying');
  const credit = payments.filter(p => p.method === 'credit');
  if (credit.length > 1 || (credit.length && !UUID.test(sale.customer_id ?? ''))) throw new Rejected('a sale on credit needs one customer');
  let owing: number;
  try {
    owing = settle(sale.total_pesewas, payments).owing_pesewas;
  } catch (e) {
    if (e instanceof RangeError) throw new Rejected(e.message);
    throw e;
  }
  if (!payments.length || owing) throw new Rejected('payment does not cover the sale');
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** What a customer owes, from the sales, returns and repayments that have arrived. */
export const DEBT = `SELECT s.customer_id, s.device_time AS at, p.amount_pesewas::int AS amount_pesewas
    FROM sale s JOIN payment p ON p.sale_id = s.id AND p.method = 'credit'
  UNION ALL SELECT s.customer_id, r.device_time, -r.credit_pesewas::int FROM sale_return r JOIN sale s ON s.id = r.sale_id WHERE r.credit_pesewas > 0
  UNION ALL SELECT customer_id, device_time, (CASE kind WHEN 'opening' THEN amount_pesewas ELSE -amount_pesewas END)::int FROM debt_entry`;

async function debtOf(db: pg.PoolClient, customerId: string, days: number, at: Date) {
  const rows = (await db.query(`SELECT at, amount_pesewas FROM (${DEBT}) d WHERE customer_id = $1`, [customerId])).rows;
  return debtState(rows.map(r => ({ at: r.at.toISOString(), amount_pesewas: r.amount_pesewas })), days, at.toISOString().slice(0, 10));
}

/** The goods have gone, so credit that should not have been given is flagged; an unknown customer is refused. */
async function checkCredit(db: pg.PoolClient, sale: Sale, amount: number) {
  const c = (await db.query('SELECT limit_pesewas::int AS "limit", days FROM customer WHERE id = $1', [sale.customer_id])).rows[0];
  if (!c) throw new Rejected('unknown customer');
  const { needs_manager } = creditCheck(await debtOf(db, sale.customer_id!, c.days, new Date(sale.device_time)), c.limit, amount);
  if (!needs_manager) return [];
  const manager = (await db.query("SELECT 1 FROM staff WHERE id = $1 AND role = 'manager'", [sale.approved_by ?? null])).rowCount;
  return manager ? [] : ['credit over the limit, or late, without a manager’s approval'];
}

// What a till records about its drawer: the columns it may set, besides its id.
const DRAWER: Record<string, readonly string[]> = {
  shift: ['till_id', 'staff_id', 'float_pesewas', 'device_time'],
  cash_movement: ['shift_id', 'staff_id', 'direction', 'amount_pesewas', 'reason', 'device_time'],
  shift_close: ['shift_id', 'closed_by', 'counted_pesewas', 'expected_pesewas', 'note', 'device_time'],
  till_event: ['till_id', 'kind', 'staff_id', 'by_staff_id', 'amount_pesewas', 'device_time'],
  customer: ['name', 'phone'], // the limit is the owner's to set, so a new customer starts with none
  debt_entry: ['customer_id', 'kind', 'method', 'amount_pesewas', 'reference', 'till_id', 'staff_id', 'shift_id', 'device_time'],
};

async function record(db: pg.PoolClient, who: Who, ops: Op[]): Promise<Result> {
  let added = 0;
  for (const o of ops) {
    if (o.op !== 'PUT') throw new Rejected('a till cannot change or delete records');
    const columns = DRAWER[o.table]!, data = o.data ?? {};
    if (columns.includes('till_id') && data.till_id !== who.tillId) throw new Rejected('record belongs to another till');
    if (o.table === 'debt_entry' && data.kind !== 'payment') throw new Rejected('a till can only record a repayment');
    if (o.table === 'customer') { data.name = String(data.name ?? '').trim().slice(0, 40); data.phone = String(data.phone ?? '').slice(0, 20); }
    if (o.table === 'customer' && !data.name) throw new Rejected('a customer needs a name');
    if (o.table === 'debt_entry') data.reference = String(data.reference ?? '').slice(0, 60);
    // a shift's money can only be moved or counted by the till that opened it
    if (columns.includes('shift_id')
      && !(await db.query('SELECT 1 FROM shift WHERE id = $1 AND till_id = $2', [data.shift_id, who.tillId])).rowCount) throw new Rejected('unknown shift');
    added += (await db.query(
      `INSERT INTO ${o.table} (id, business_id, ${columns.join()}) VALUES (${params(2 + columns.length)}) ON CONFLICT (id) DO NOTHING`,
      [o.id, who.businessId, ...columns.map(k => data[k] ?? null)])).rowCount ?? 0;
  }
  return { status: added ? 'applied' : 'duplicate' };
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
  // staff sign-in is optional: a shop with nobody added sells as before
  const people = (await db.query('SELECT id, role, active FROM staff')).rows;
  if (people.some(p => sellsAtTill(p.role))) {
    const found = (id: string | null | undefined) => people.find(p => p.id === id);
    if (!found(sale.staff_id)) flags.push('nobody was signed in');
    if (sale.discount_pesewas > 0 && found(sale.approved_by)?.role !== 'manager') flags.push('discount without a manager’s approval');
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
  const paid = (await db.query('SELECT id, method, amount_pesewas, reference FROM payment WHERE sale_id = $1', [sale.id])).rows;
  const same = (a: object[], b: object[], fields: readonly string[]) => a.map(r => key(r, fields)).sort().join() === b.map(r => key(r, fields)).sort().join();
  return same(stored, lines, lineFields) && same(paid, payments, ['id', 'method', 'amount_pesewas', 'reference']);
}
