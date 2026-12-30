import { PowerSyncDatabase, WASQLiteVFS } from '@powersync/web';
import { uuidv7 } from 'uuidv7';
import { debtState, receiptNo, recordSale, refundFor, settle, splitRefund, type Entry, type Payment, type SoldLine, type TaxClass, type TaxRate } from '@counter/domain';
import { schema } from '@counter/sync';

const API = 'http://127.0.0.1:56061';
const SYNC = 'http://127.0.0.1:58081';

export type Till = { id: string; code: string; credential: string; lastReceiptNo: number; lastReturnNo: number; revoked: boolean };
export type CartLine = { product_id: string; name: string; qty: number; unit_price_pesewas: number; tax_class: TaxClass; size_id?: string | null; pieces?: number };

// Only tells apart two tills tried side by side in one browser. Who the till is comes from enrolment.
const slot = new URLSearchParams(location.search).get('till') ?? 'till';

/** Null until the till is enrolled. Kept in the till's database, so a restart with no network still knows. */
export let till: Till | null = null;

export const db = new PowerSyncDatabase({
  schema,
  // named explicitly: 'auto' can fall back to memory, which would lose unsynced sales
  database: { dbFilename: `counter-${slot}.db`, vfs: WASQLiteVFS.OPFSCoopSyncVFS },
});

export async function loadTill() {
  const d = await db.getOptional<{ till_id: string; code: string; credential: string; last_receipt_no: number; last_return_no: number | null; revoked: number }>('SELECT * FROM device');
  till = d && { id: d.till_id, code: d.code, credential: d.credential, lastReceiptNo: d.last_receipt_no, lastReturnNo: d.last_return_no ?? 0, revoked: d.revoked === 1 };
  return till;
}

/** Trades the owner's one-time code for this till's own secret. Needs the network. */
export async function enrol(code: string) {
  const res = await fetch(`${API}/till/enrol`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }),
  });
  const got = await res.json();
  if (!res.ok) throw new Error(got.error ?? `enrol: ${res.status}`);
  // unsent sales belong to the till that made them, so another till's code cannot take them over
  if (till && till.id !== got.tillId && await queueLength()) throw new Error(`Use a code for ${till.code}: it still has sales to send.`);
  await db.writeTransaction(async tx => {
    await tx.execute('DELETE FROM device');
    await tx.execute('INSERT INTO device (id, till_id, code, credential, last_receipt_no, last_return_no, revoked) VALUES (?,?,?,?,?,?,0)',
      ['this', got.tillId, got.tillCode, got.credential, got.lastReceiptNo, got.lastReturnNo]);
  });
}

let token: string | null = null;
async function getToken() {
  if (!token) {
    const res = await fetch(`${API}/till/token`, { method: 'POST', headers: { authorization: `Device ${till!.credential}` } });
    if (res.status === 401) {
      await db.execute('UPDATE device SET revoked = 1');
      await loadTill();
    }
    if (!res.ok) throw new Error(`token: ${res.status}`);
    token = (await res.json()).token as string;
  }
  return token;
}

async function upload() {
  const tx = await db.getNextCrudTransaction();
  if (!tx) return;
  const res = await fetch(`${API}/upload`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify({ ops: tx.crud.map(o => ({ op: o.op, table: o.table, id: o.id, data: o.opData })) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 401) token = null;
  // anything but a clear answer keeps the sale in the queue
  if (!res.ok) throw new Error(`upload: ${res.status}`);
  await tx.complete(); // applied, duplicate, or rejected and recorded by the server
}

export const connect = () => db.connect({
  powerSyncEndpoint: SYNC,
  authenticator: { resolveCredentials: getToken, invalidateCredentials: () => { token = null; } },
  upload,
  retryDelayMs: 1000,
  crudUploadThrottleMs: 100,
});

type Reader = Pick<typeof db, 'getOptional' | 'getAll'>;

/** The business's VAT settings and the rates, from this till's own copy. */
export async function shop(from: Reader = db) {
  const b = await from.getOptional<{ name: string; tin: string | null; vat_registered: number; prices_include_tax: number }>(
    'SELECT name, tin, vat_registered, prices_include_tax FROM business');
  if (!b) return null; // a new till has not downloaded the shop yet
  const rates = await from.getAll<TaxRate>('SELECT tax_class, code, bps, starts_on AS "from" FROM tax_rate');
  return { name: b.name, tin: b.tin, vat_registered: b.vat_registered === 1, prices_include_tax: b.prices_include_tax === 1, rates };
}

/** One way of paying part of a sale. `confirmed` is only for showing: the server decides it again. */
export type Tender = Payment & { reference?: string; confirmed?: boolean };

/**
 * Saves the sale and how it was paid on this till in one local transaction. Never waits for the network.
 * With no payments given, the customer paid exactly, in cash.
 */
export async function completeSale(lines: CartLine[], tenders?: Tender[], by: SoldBy = {}) {
  const me = till;
  if (!me || me.revoked) throw new Error('this till is not enrolled');
  const id = uuidv7();
  return db.writeTransaction(async tx => {
    const counter = await tx.getOptional<{ last_no: number }>("SELECT last_no FROM till_counter WHERE id = 'receipt'");
    const synced = await tx.get<{ n: number | null }>(
      'SELECT MAX(CAST(substr(receipt_no, ?) AS INTEGER)) AS n FROM sale WHERE till_id = ?', [me.code.length + 2, me.id]);
    const next = Math.max(counter?.last_no ?? 0, synced.n ?? 0, me.lastReceiptNo) + 1;
    // local-only tables are views, which have no upsert
    if (counter) await tx.execute("UPDATE till_counter SET last_no = ? WHERE id = 'receipt'", [next]);
    else await tx.execute("INSERT INTO till_counter (id, last_no) VALUES ('receipt', ?)", [next]);
    const receipt = receiptNo(me.code, next);
    const settings = await shop(tx);
    if (!settings) throw new Error('this till has not downloaded the shop yet');
    const now = new Date().toISOString();
    const { sale, lines: figures } = recordSale({ ...settings, lines, date: now.slice(0, 10), discount: by.discountBps ? { percent_bps: by.discountBps } : undefined });
    const payments = tenders?.length ? tenders : [{ method: 'cash' as const, amount_pesewas: sale.total_pesewas }];
    const { owing_pesewas, change_pesewas } = settle(sale.total_pesewas, payments);
    if (owing_pesewas) throw new Error('the payment does not cover the sale');
    const customerId = payments.some(p => p.method === 'credit') ? by.customerId : null;
    if (customerId === undefined) throw new Error('choose who is buying on credit');
    await insert(tx, 'sale', { id, till_id: me.id, receipt_no: receipt, device_time: now, staff_id: by.staffId ?? null, shift_id: by.shiftId ?? null, approved_by: by.approvedBy ?? null, customer_id: customerId, ...sale });
    for (const [i, l] of figures.entries()) {
      await insert(tx, 'sale_line', { id: uuidv7(), sale_id: id, product_id: lines[i]!.product_id, size_id: lines[i]!.size_id ?? null, pieces: lines[i]!.pieces ?? 1, name: lines[i]!.name, ...l });
    }
    for (const p of payments) {
      await insert(tx, 'payment', { id: uuidv7(), sale_id: id, method: p.method, amount_pesewas: p.amount_pesewas, reference: p.reference ?? null, confirmed: !!p.confirmed });
    }
    return { id, receipt, at: now, sale, settings, payments, change: change_pesewas, servedBy: by.name ?? '' };
  });
}

export type SoldBy = { staffId?: string; shiftId?: string; approvedBy?: string; discountBps?: number; name?: string; customerId?: string };
export type Shift = { id: string; staff_id: string; float_pesewas: number; device_time: string };

// Drawer records. Each is one upload of its own, in the order it happened.
const now = () => new Date().toISOString();
export const openShift = (staffId: string, float: number) =>
  insert(db, 'shift', { id: uuidv7(), till_id: till!.id, staff_id: staffId, float_pesewas: float, device_time: now() });
export const moveCash = (shiftId: string, staffId: string, direction: 'in' | 'out', amount: number, reason: string) =>
  insert(db, 'cash_movement', { id: uuidv7(), shift_id: shiftId, staff_id: staffId, direction, amount_pesewas: amount, reason, device_time: now() });
export const closeShift = (shiftId: string, closedBy: string, counted: number, expected: number, note: string) =>
  insert(db, 'shift_close', { id: uuidv7(), shift_id: shiftId, closed_by: closedBy, counted_pesewas: counted, expected_pesewas: expected, note, device_time: now() });
export const logEvent = (kind: 'discount' | 'sale_cleared' | 'pin_locked' | 'pin_unlocked', staffId: string, byStaffId: string | null, amount: number) =>
  insert(db, 'till_event', { id: uuidv7(), till_id: till!.id, kind, staff_id: staffId, by_staff_id: byStaffId, amount_pesewas: amount, device_time: now() });

/** What this till knows went through a shift's drawer. */
export async function drawer(shift: Shift) {
  // only the cash part of a sale goes in the drawer
  const sales = await db.getAll<{ total: number }>(
    `SELECT total_pesewas - coalesce((SELECT sum(amount_pesewas) FROM payment p WHERE p.sale_id = sale.id AND p.method <> 'cash'), 0) AS total
     FROM sale WHERE shift_id = ?`, [shift.id]);
  const moves = await db.getAll<{ direction: 'in' | 'out'; amount_pesewas: number; reason: string }>(
    'SELECT direction, amount_pesewas, reason FROM cash_movement WHERE shift_id = ? ORDER BY device_time', [shift.id]);
  // refunds left the same drawer, less what came off a debt instead
  const returns = await db.getAll<{ return_no: string; cash: number }>(
    'SELECT return_no, refund_pesewas - coalesce(credit_pesewas, 0) AS cash FROM sale_return WHERE shift_id = ? ORDER BY device_time', [shift.id]);
  moves.push(...returns.filter(r => r.cash).map(r => ({ direction: 'out' as const, amount_pesewas: r.cash, reason: `return ${r.return_no}` })));
  const repaid = await db.getAll<{ name: string; amount_pesewas: number }>(
    `SELECT c.name, d.amount_pesewas FROM debt_entry d JOIN customer c ON c.id = d.customer_id WHERE d.shift_id = ? AND d.method = 'cash' ORDER BY d.device_time`, [shift.id]);
  moves.push(...repaid.map(r => ({ direction: 'in' as const, amount_pesewas: r.amount_pesewas, reason: `repaid by ${r.name}` })));
  return { float: shift.float_pesewas, sales: sales.map(s => s.total), moves };
}

export type Customer = { id: string; name: string; phone: string; limit_pesewas: number; days: number; owes_pesewas: number; due_on: string | null; days_late: number };

/** The debt book as this till knows it. */
export async function customers(from: Reader = db): Promise<Customer[]> {
  // a customer just added here has no limit yet: the columns are filled in when the server's copy arrives
  const all = await from.getAll<{ id: string; name: string; phone: string | null; limit_pesewas: number | null; days: number | null }>('SELECT * FROM customer ORDER BY name');
  const entries = await from.getAll<Entry & { customer_id: string }>(
    `SELECT s.customer_id, s.device_time AS at, p.amount_pesewas FROM sale s JOIN payment p ON p.sale_id = s.id AND p.method = 'credit'
     UNION ALL SELECT s.customer_id, r.device_time, -r.credit_pesewas FROM sale_return r JOIN sale s ON s.id = r.sale_id WHERE r.credit_pesewas > 0
     UNION ALL SELECT customer_id, device_time, CASE kind WHEN 'opening' THEN amount_pesewas ELSE -amount_pesewas END FROM debt_entry`);
  const today = now().slice(0, 10);
  return all.map(c => ({ ...c, phone: c.phone ?? '', limit_pesewas: c.limit_pesewas ?? 0, days: c.days ?? 30,
    ...debtState(entries.filter(e => e.customer_id === c.id), c.days ?? 30, today) }));
}

export async function addCustomer(name: string, phone: string) {
  const id = uuidv7();
  await insert(db, 'customer', { id, name, phone });
  return id;
}
export const repay = (customerId: string, method: 'cash' | 'momo' | 'card', amount: number, reference: string, by: { staffId: string; shiftId: string }) =>
  insert(db, 'debt_entry', { id: uuidv7(), customer_id: customerId, kind: 'payment', method, amount_pesewas: amount, reference, till_id: till!.id, staff_id: by.staffId, shift_id: by.shiftId, device_time: now() });

export type Momo = { status: 'pending' | 'code' | 'paid' | 'failed'; message: string };

/** The server answered, and said no. Any other failure means nothing is known. */
export class MomoRefused extends Error {}

/** MoMo requests go straight to the server: they need the internet, and nothing about them waits in the queue. */
async function momoCall(path: string, body?: object): Promise<Momo> {
  const res = await fetch(`${API}/till/momo${path}`, {
    method: body ? 'POST' : 'GET', body: body && JSON.stringify(body), signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await getToken()}` },
  });
  if (res.status === 401) token = null;
  const got = await res.json();
  if (!res.ok) throw new MomoRefused(got.error ?? 'The server did not answer.');
  return got as Momo;
}
export const momoAsk = (id: string, amount: number, phone: string, network: string) => momoCall('', { id, amount, phone, network });
export const momoStatus = (id: string) => momoCall(`/${id}`);
export const momoCode = (id: string, code: string) => momoCall(`/${id}/code`, { code });

export type SoldLineRow = SoldLine & { id: string; product_id: string; name: string; unit_price_pesewas: number; returned: number; photo: string | null };

/** Saves a return and its lines together on this till. Never waits for the network. */
export async function completeReturn(saleId: string, picks: { line: SoldLineRow; qty: number; restock: boolean }[], reason: string,
  by: { staffId: string; shiftId: string; approvedBy: string }) {
  const me = till;
  if (!me || me.revoked) throw new Error('this till is not enrolled');
  const id = uuidv7(), at = now();
  return db.writeTransaction(async tx => {
    const counter = await tx.getOptional<{ last_no: number }>("SELECT last_no FROM till_counter WHERE id = 'return'");
    const synced = await tx.get<{ n: number | null }>(
      'SELECT MAX(CAST(substr(return_no, ?) AS INTEGER)) AS n FROM sale_return WHERE till_id = ?', [me.code.length + 3, me.id]);
    const next = Math.max(counter?.last_no ?? 0, synced.n ?? 0, me.lastReturnNo) + 1;
    if (counter) await tx.execute("UPDATE till_counter SET last_no = ? WHERE id = 'return'", [next]);
    else await tx.execute("INSERT INTO till_counter (id, last_no) VALUES ('return', ?)", [next]);
    const returnNo = `${me.code}-R${String(next).padStart(6, '0')}`;
    const lines = [];
    for (const p of picks) {
      // read again here, so a second press cannot take the same goods back twice
      const { n } = await tx.get<{ n: number }>('SELECT coalesce(sum(qty), 0) AS n FROM sale_return_line WHERE sale_line_id = ?', [p.line.id]);
      lines.push({ id: uuidv7(), return_id: id, sale_line_id: p.line.id, qty: p.qty, restock: p.restock, ...refundFor(p.line, n, p.qty) });
    }
    const refund = lines.reduce((s, l) => s + l.amount_pesewas, 0);
    const { credit_pesewas } = await refundSplit(tx, saleId, refund);
    await insert(tx, 'sale_return', { id, till_id: me.id, sale_id: saleId, return_no: returnNo, reason, refund_pesewas: refund, credit_pesewas,
      staff_id: by.staffId, shift_id: by.shiftId, approved_by: by.approvedBy, device_time: at });
    for (const l of lines) await insert(tx, 'sale_return_line', l);
    return { returnNo, refund, credit: credit_pesewas, at };
  });
}

/** How much of a refund comes off the customer's debt, and how much is handed over. */
export async function refundSplit(from: Reader, saleId: string, refund: number) {
  const s = await from.getOptional<{ customer_id: string | null; left: number }>(
    `SELECT customer_id,
       (SELECT coalesce(sum(amount_pesewas), 0) FROM payment WHERE sale_id = sale.id AND method = 'credit')
       - (SELECT coalesce(sum(credit_pesewas), 0) FROM sale_return WHERE sale_id = sale.id) AS left
     FROM sale WHERE id = ?`, [saleId]);
  const who = s?.customer_id ? (await customers(from)).find(c => c.id === s.customer_id) : undefined;
  return { ...splitRefund(refund, s?.left ?? 0, who?.owes_pesewas ?? 0), name: who?.name ?? '' };
}

/** A delivery, write-off or count: one record and its lines, sent together. */
export async function saveStock(kind: 'delivery' | 'writeoff' | 'count', staffId: string, lines: { product_id: string; qty: number; expires?: string | null }[],
  extra: { supplier?: string; note_no?: string; reason?: string } = {}) {
  const id = uuidv7();
  await db.writeTransaction(async tx => {
    await insert(tx, 'stock_doc', { id, kind, till_id: till!.id, staff_id: staffId, device_time: now(), supplier: '', note_no: '', reason: '', ...extra });
    for (const l of lines) await insert(tx, 'stock_doc_line', { id: uuidv7(), doc_id: id, product_id: l.product_id, qty: l.qty, expires: l.expires ?? null });
  });
}

/** Column names come from our own code, never from input. */
function insert(tx: { execute: (sql: string, values: unknown[]) => Promise<unknown> }, table: 'sale' | 'sale_line' | 'payment' | 'shift' | 'cash_movement' | 'shift_close' | 'till_event' | 'sale_return' | 'sale_return_line' | 'stock_doc' | 'stock_doc_line' | 'customer' | 'debt_entry', row: Record<string, string | number | boolean | null>) {
  const columns = Object.keys(row);
  return tx.execute(`INSERT INTO ${table} (${columns.join()}) VALUES (${columns.map(() => '?').join()})`,
    Object.values(row).map(v => (typeof v === 'boolean' ? Number(v) : v)));
}

export async function queueLength() {
  return (await db.get<{ n: number }>('SELECT COUNT(DISTINCT tx_id) AS n FROM ps_crud')).n;
}
