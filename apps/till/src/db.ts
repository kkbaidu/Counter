import { PowerSyncDatabase, WASQLiteVFS } from '@powersync/web';
import { uuidv7 } from 'uuidv7';
import { lineTotal, receiptNo, saleTotal } from '@counter/domain';
import { schema } from '@counter/sync';

const API = 'http://127.0.0.1:56061';
const SYNC = 'http://127.0.0.1:58081';

export type Till = { id: string; code: string };
export type CartLine = { product_id: string; name: string; qty: number; unit_price_pesewas: number };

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
    await tx.execute('INSERT INTO sale (id, till_id, receipt_no, total_pesewas, device_time) VALUES (?,?,?,?,?)',
      [id, till.id, receipt, saleTotal(lines), new Date().toISOString()]);
    for (const l of lines) {
      await tx.execute(
        'INSERT INTO sale_line (id, sale_id, product_id, name, qty, unit_price_pesewas, line_total_pesewas) VALUES (?,?,?,?,?,?,?)',
        [uuidv7(), id, l.product_id, l.name, l.qty, l.unit_price_pesewas, lineTotal(l.qty, l.unit_price_pesewas)]);
    }
    return { id, receipt };
  });
}

export async function queueLength() {
  return (await db.get<{ n: number }>('SELECT COUNT(DISTINCT tx_id) AS n FROM ps_crud')).n;
}
