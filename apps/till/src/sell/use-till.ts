// Everything the screen reads from the till's own database, refreshed when it changes.
import { useEffect, useState } from 'react';
import type { Role } from '@counter/domain';
import { connect, db, loadTill, queueLength, shop, till, type Shift, type Till } from '../db.ts';
import { keepPhotos } from './photo.tsx';

export type Size = { id: string; product_id: string; name: string; pieces: number; price_pesewas: number; barcode: string | null };
export type Product = {
  id: string; name: string; price_pesewas: number; tax_class: 'standard' | 'exempt' | 'zero'; category: string | null; photo: string | null;
  unit_name: string | null; barcode: string | null; low_at: number | null; sizes: Size[];
};
export type Person = { id: string; name: string; role: Role; pin_hash: string };
export type Shop = NonNullable<Awaited<ReturnType<typeof shop>>>;
export type Sync = { state: 'synced' | 'waiting' | 'offline' | 'problem'; text: string };
export type State = {
  till: Till | null; shop: Shop | null; branch: string; products: Product[]; sync: Sync;
  refused: { receipt_no: string | null; reason: string }[];
  people: Person[]; shift: Shift | null;
};

async function read(): Promise<State> {
  await loadTill();
  const waiting = await queueLength();
  const refused = await db.getAll<{ receipt_no: string | null; reason: string }>('SELECT receipt_no, reason FROM rejected_write WHERE till_id = ? ORDER BY receipt_no', [till?.id ?? '']);
  const status = db.currentStatus;
  const [state, text]: [Sync['state'], string] = !till ? ['offline', 'Not enrolled.']
    : till.revoked ? ['problem', `This till has been turned off. Ask the owner. ${waiting} sale(s) waiting.`]
    : refused.length ? ['problem', `Problem: ${refused.length} sale(s) refused. A manager must look.`]
    : !status.connected ? ['offline', `Offline. ${waiting} sale(s) waiting.`]
    : waiting ? ['waiting', `Sending. ${waiting} sale(s) waiting.`]
    : status.hasSynced ? ['synced', 'Synced'] : ['waiting', 'Downloading the shop…'];
  const branch = await db.getOptional<{ name: string }>('SELECT name FROM branch WHERE code = ?', [till?.code.split('-')[0] ?? '']);
  const sizes = await db.getAll<Size>('SELECT * FROM product_size WHERE active = 1 ORDER BY pieces, name');
  const bySize = new Map<string, Size[]>();
  for (const s of sizes) bySize.set(s.product_id, [...bySize.get(s.product_id) ?? [], s]);
  const products = (await db.getAll<Product>('SELECT * FROM product WHERE coalesce(active, 1) = 1 ORDER BY name'))
    .map(p => ({ ...p, sizes: bySize.get(p.id) ?? [] }));
  const people = (await db.getAll<Person>('SELECT * FROM staff WHERE active = 1 ORDER BY name'));
  const shift = await db.getOptional<Shift>(
    'SELECT * FROM shift s WHERE till_id = ? AND NOT EXISTS (SELECT 1 FROM shift_close c WHERE c.shift_id = s.id) ORDER BY device_time DESC LIMIT 1', [till?.id ?? '']);
  return { people, shift, till: till && { ...till }, shop: await shop(), branch: branch?.name ?? '', products, sync: { state, text }, refused };
}

export function useTill() {
  const [state, setState] = useState<State | null>(null);
  useEffect(() => {
    let reading = false, again = false, gone = false;
    async function refresh() {
      if (reading) { again = true; return; }
      reading = true;
      do {
        again = false;
        const next = await read();
        if (!gone) setState(next);
      } while (again);
      reading = false;
    }
    const stop = new AbortController();
    db.onChangeWithCallback({ onChange: () => void refresh() },
      { tables: ['product', 'product_size', 'business', 'branch', 'tax_rate', 'sale', 'rejected_write', 'staff', 'shift', 'shift_close', 'sale_return', 'stock_movement', 'stock_count_decision', 'payment', 'customer', 'debt_entry', 'device', 'ps_crud'], rawTableNames: true, throttleMs: 100, signal: stop.signal } as any);
    const unlisten = db.registerListener({ statusChanged: () => void refresh() });
    void refresh().then(() => { if (till && !till.revoked) void connect(); });
    return () => { gone = true; stop.abort(); unlisten(); };
  }, []);
  const photos = state?.products.map(p => p.photo).join();
  useEffect(() => { if (state) void keepPhotos(state.products.map(p => p.photo)); }, [photos]);
  return state;
}
