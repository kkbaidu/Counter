import { PowerSyncDatabase, WASQLiteVFS } from '@powersync/web';
import { uuidv7 } from 'uuidv7';
import { receiptNo, recordSale, type TaxClass, type TaxRate } from '@counter/domain';
import { schema } from '@counter/sync';

const API = 'http://127.0.0.1:56061';
const SYNC = 'http://127.0.0.1:58081';

export type Till = { id: string; code: string };
export type CartLine = { product_id: string; name: string; qty: number; unit_price_pesewas: number; tax_class: TaxClass };

// Which till this is. Remembered so a restart with no network still knows.
const code = new URLSearchParams(location.search).get('till') ?? localStorage.getItem('till') ?? 'MAD-1';
localStorage.setItem('till', code);
export const till: Till = { id: `00000000-0000-4000-8000-0000000000a${code.endsWith('2') ? 2 : 1}`, code };

export const db = new PowerSyncDatabase({
  schema,
  // named explicitly: 'auto' can fall back to memory, which would lose unsynced sales
  database: { dbFilename: `counter-${code}.db`, vfs: WASQLiteVFS.OPFSCoopSyncVFS },
});

let token: string | null = null;
async function getToken() {
  if (!token) {
    const res = await fetch(`${API}/dev/token?till=${code}`);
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
  const b = await from.getOptional<{ vat_registered: number; prices_include_tax: number }>('SELECT vat_registered, prices_include_tax FROM business');
  if (!b) return null; // a new till has not downloaded the shop yet
  const rates = await from.getAll<TaxRate>('SELECT tax_class, code, bps, starts_on AS "from" FROM tax_rate');
  return { vat_registered: b.vat_registered === 1, prices_include_tax: b.prices_include_tax === 1, rates };
}

/** Saves the sale on this till in one local transaction. Never waits for the network. */
export async function completeSale(lines: CartLine[]) {
  const id = uuidv7();
  return db.writeTransaction(async tx => {
    const counter = await tx.getOptional<{ last_no: number }>("SELECT last_no FROM till_counter WHERE id = 'receipt'");
    const synced = await tx.get<{ n: number | null }>(
      'SELECT MAX(CAST(substr(receipt_no, ?) AS INTEGER)) AS n FROM sale WHERE till_id = ?', [code.length + 2, till.id]);
    const next = Math.max(counter?.last_no ?? 0, synced.n ?? 0) + 1;
    // local-only tables are views, which have no upsert
    if (counter) await tx.execute("UPDATE till_counter SET last_no = ? WHERE id = 'receipt'", [next]);
    else await tx.execute("INSERT INTO till_counter (id, last_no) VALUES ('receipt', ?)", [next]);
    const receipt = receiptNo(code, next);
    const settings = await shop(tx);
    if (!settings) throw new Error('this till has not downloaded the shop yet');
    const now = new Date().toISOString();
    const { sale, lines: figures } = recordSale({ ...settings, lines, date: now.slice(0, 10) });
    await insert(tx, 'sale', { id, till_id: till.id, receipt_no: receipt, device_time: now, ...sale });
    for (const [i, l] of figures.entries()) {
      await insert(tx, 'sale_line', { id: uuidv7(), sale_id: id, product_id: lines[i]!.product_id, name: lines[i]!.name, ...l });
    }
    return { id, receipt };
  });
}

/** Column names come from our own code, never from input. */
function insert(tx: { execute: (sql: string, values: unknown[]) => Promise<unknown> }, table: 'sale' | 'sale_line', row: Record<string, string | number | boolean>) {
  const columns = Object.keys(row);
  return tx.execute(`INSERT INTO ${table} (${columns.join()}) VALUES (${columns.map(() => '?').join()})`,
    Object.values(row).map(v => (typeof v === 'boolean' ? Number(v) : v)));
}

export async function queueLength() {
  return (await db.get<{ n: number }>('SELECT COUNT(DISTINCT tx_id) AS n FROM ps_crud')).n;
}
