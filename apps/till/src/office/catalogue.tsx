// Holds the product list for the Products pages and sends changes to it.
import type { ImportRow } from '@counter/domain';
import { useCallback, useEffect, useState } from 'react';
import { call, NO_NET, Unreachable, type Reply } from './api.ts';
import { Note, useOnline } from '../ui.tsx';
import { Import } from './import.tsx';
import { Products, type Product } from './products.tsx';

export function Catalogue({ businessId, onSignOut }: { businessId: string; onSignOut: () => void }) {
  const [data, setData] = useState<{ products: Product[]; vatRegistered: boolean } | null>(null);
  const [importing, setImporting] = useState(false);
  const [filter, setFilter] = useState('All');
  const [problem, setProblem] = useState('');
  const online = useOnline();

  /** The answer, or a sentence saying what went wrong. */
  const ask = useCallback(async (path: string, body?: object): Promise<Reply | string> => {
    try {
      const r = await call(path, body);
      if (r.status === 401) onSignOut();
      return r.ok ? r : r.status === 400 || r.status === 409 ? r.data?.error ?? 'That did not work.' : 'That did not work. Try again.';
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      return NO_NET;
    }
  }, [onSignOut]);
  const load = useCallback(async () => {
    const got = await ask(`/owner/products?businessId=${businessId}`);
    if (typeof got === 'string') return setProblem(got);
    setProblem('');
    setData(got.data);
  }, [ask, businessId]);
  useEffect(() => { void load(); }, [load, online]);

  const post = async (path: string, body: object) => {
    const got = await ask(path, { businessId, ...body });
    if (typeof got === 'string') return got;
    await load();
    return null;
  };
  const send = async (rows: ImportRow[]) => {
    const got = await ask('/owner/products/import', { businessId, rows });
    if (typeof got === 'string') return got;
    await load();
    return got.data as { added: number; updated: number; skipped: number };
  };

  return <>
    {(!online || problem) && !importing && <Note kind="warn" icon="cloud-slash">{problem || NO_NET}</Note>}
    {importing && data
      ? <Import products={data.products} vat={data.vatRegistered} send={send} onDone={show => { setFilter(show); setImporting(false); }} />
      : <Products products={data?.products ?? []} vat={data?.vatRegistered ?? false} ready={!!data} post={post} onImport={() => setImporting(true)} filter={filter} setFilter={setFilter} />}
  </>;
}
