import { PowerSyncDatabase, WASQLiteVFS } from '@powersync/web';
import { uuidv7 } from 'uuidv7';
import { receiptNo, recordSale, refundFor, settle, type SoldLine, type TaxClass, type TaxRate } from '@counter/domain';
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

/**
 * Saves the sale and its cash on this till in one local transaction. Never waits for the network.
 * With no amount given, the customer paid exactly.
 */
export async function completeSale(lines: CartLine[], cashPesewas?: number, by: SoldBy = {}) {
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
    const cash = cashPesewas ?? sale.total_pesewas;
    const { owing_pesewas, change_pesewas } = settle(sale.total_pesewas, [{ method: 'cash', amount_pesewas: cash }]);
    if (owing_pesewas) throw new Error('the cash does not cover the sale');
    await insert(tx, 'sale', { id, till_id: me.id, receipt_no: receipt, device_time: now, staff_id: by.staffId ?? null, shift_id: by.shiftId ?? null, approved_by: by.approvedBy ?? null, ...sale });
    for (const [i, l] of figures.entries()) {
      await insert(tx, 'sale_line', { id: uuidv7(), sale_id: id, product_id: lines[i]!.product_id, size_id: lines[i]!.size_id ?? null, pieces: lines[i]!.pieces ?? 1, name: lines[i]!.name, ...l });
    }
    await insert(tx, 'payment', { id: uuidv7(), sale_id: id, method: 'cash', amount_pesewas: cash });
    return { id, receipt, at: now, sale, settings, cash, change: change_pesewas, servedBy: by.name ?? '' };
  });
}

export type SoldBy = { staffId?: string; shiftId?: string; approvedBy?: string; discountBps?: number; name?: string };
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
  const sales = await db.getAll<{ total: number }>('SELECT total_pesewas AS total FROM sale WHERE shift_id = ?', [shift.id]);
  const moves = await db.getAll<{ direction: 'in' | 'out'; amount_pesewas: number; reason: string }>(
    'SELECT direction, amount_pesewas, reason FROM cash_movement WHERE shift_id = ? ORDER BY device_time', [shift.id]);
  // refunds left the same drawer
  const returns = await db.getAll<{ return_no: string; refund_pesewas: number }>('SELECT return_no, refund_pesewas FROM sale_return WHERE shift_id = ? ORDER BY device_time', [shift.id]);
  moves.push(...returns.map(r => ({ direction: 'out' as const, amount_pesewas: r.refund_pesewas, reason: `return ${r.return_no}` })));
  return { float: shift.float_pesewas, sales: sales.map(s => s.total), moves };
}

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
    await insert(tx, 'sale_return', { id, till_id: me.id, sale_id: saleId, return_no: returnNo, reason, refund_pesewas: refund,
      staff_id: by.staffId, shift_id: by.shiftId, approved_by: by.approvedBy, device_time: at });
    for (const l of lines) await insert(tx, 'sale_return_line', l);
    return { returnNo, refund, at };
  });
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
function insert(tx: { execute: (sql: string, values: unknown[]) => Promise<unknown> }, table: 'sale' | 'sale_line' | 'payment' | 'shift' | 'cash_movement' | 'shift_close' | 'till_event' | 'sale_return' | 'sale_return_line' | 'stock_doc' | 'stock_doc_line', row: Record<string, string | number | boolean | null>) {
  const columns = Object.keys(row);
  return tx.execute(`INSERT INTO ${table} (${columns.join()}) VALUES (${columns.map(() => '?').join()})`,
    Object.values(row).map(v => (typeof v === 'boolean' ? Number(v) : v)));
}

export async function queueLength() {
  return (await db.get<{ n: number }>('SELECT COUNT(DISTINCT tx_id) AS n FROM ps_crud')).n;
}
