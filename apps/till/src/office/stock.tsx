// Stock levels, deliveries, corrections and the stock keeper's counts (approved mock-up, pos-brief/mockups/stock.html).
import { stockStatus, toPesewas } from '@counter/domain';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Delivery, type Item } from '../delivery.tsx';
import { Photo } from '../sell/photo.tsx';
import { Dialog, Icon, Note, useEnter, useOnline } from '../ui.tsx';
import { call, NO_NET, Unreachable } from './api.ts';
import { money } from './products.tsx';

type Product = { id: string; name: string; photo: string | null; price: number; lowAt: number; have: number; counted: boolean; barcode: string | null; sizes: { name: string; pieces: number }[] };
type Stock = { products: Product[]; counts: { id: string; who: string | null; at: string }[] };
type One = { product: Product; soldWeek: number; days: { day: string; have: number; delivery: boolean }[]; history: { at: string; kind: string; qty: number; who: string | null; detail: string | null }[] };
type CountDoc = { who: string | null; at: string; lines: { productId: string; name: string; photo: string | null; price: number; counted: number; expected: number }[] };
type Props = { businessId: string; onSignOut: () => void };

const when = (at: string) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** One thing from the server, and a way to change it. */
export function useServer<T>(path: string, { businessId, onSignOut }: Props) {
  const [data, setData] = useState<T | null>(null);
  const [problem, setProblem] = useState('');
  const online = useOnline();
  /** Returns whether it worked. */
  const send = useCallback(async (to: string, body?: object) => {
    try {
      const r = await call(body ? to : `${to}${to.includes('?') ? '&' : '?'}businessId=${businessId}`, body && { businessId, ...body });
      if (r.status === 401) { onSignOut(); return false; }
      if (!r.ok) { setProblem(r.data?.error ?? 'That did not work. Try again.'); return false; }
      setProblem('');
      if (!body) setData(r.data);
      return true;
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      setProblem(NO_NET);
      return false;
    }
  }, [businessId, onSignOut]);
  const load = useCallback(() => send(path), [send, path]);
  useEffect(() => { void load(); }, [load, online]);
  return { data, load, send, online, note: problem || !online ? <Note kind="warn" icon="cloud-slash">{problem || NO_NET}</Note> : null };
}

const Back = () => <a className="chip" href="#stock"><Icon name="arrow-left" /> All stock</a>;
const statusOf = (p: Product) => stockStatus(p.have, p.lowAt, p.counted);
const ORDER = { out: 0, low: 1, ok: 2, uncounted: 3 };

export function StockPage(props: Props) {
  const { data, note } = useServer<Stock>('/owner/stock', props);
  const list = useEnter<HTMLDivElement>('.sitem', !!data);
  const products = [...data?.products ?? []].sort((a, b) => ORDER[statusOf(a)] - ORDER[statusOf(b)]);
  const n = (s: string) => products.filter(p => statusOf(p) === s).length;
  const SHARES = [['ok', '', 'fine'], ['low', 'low', 'running low'], ['out', 'out', 'out'], ['uncounted', 'none', 'not counted yet']] as const;
  return <><div className="head-row"><h1>Stock</h1><span className="acts"><a className="button primary" href="#stock/receive"><Icon name="truck" />Receive</a></span></div>
    {note}
    {data?.counts.map(c => <a className="ev warn" key={c.id} href={`#count/${c.id}`}><span className="ib"><Icon name="clipboard-text" /></span>
      <span><b>{c.who ?? 'Someone'} sent a count</b><br /><span className="small muted">{when(c.at)} · check before it changes stock</span></span></a>)}
    {data && <section className="card"><h2>{products.length} products</h2>
      <div className="health" role="img" aria-label={SHARES.map(([s, , label]) => `${n(s)} ${label}`).join(', ')}>{SHARES.map(([s, css]) => n(s) > 0 && <i key={s} className={css} style={{ ['--n' as string]: n(s) }} />)}</div>
      <div className="legend">{SHARES.map(([s, css, label]) => <span key={s}><i className={css} />{n(s)} {label}</span>)}</div></section>}
    <div className="slist" ref={list}>{products.map(p => { const s = statusOf(p), max = Math.max(p.lowAt * 4, p.have, 1); return <a className="sitem" key={p.id} href={`#stock/${p.id}`}>
      <Photo className="thumb" src={p.photo} /><span><b>{p.name}</b><span className="muted small">{s === 'out' ? <span className="chip warn">{p.have < 0 ? `${p.have}, check the count` : 'Out of stock'}</span>
        : s === 'uncounted' ? 'Not counted yet' : `${p.have} on the shelf${s === 'low' ? ' · low' : ''}`}</span></span>
      <span className="end">{s !== 'uncounted' && <span className="level" aria-hidden="true"><span className="track"><i className={s === 'ok' ? '' : 'low'} style={{ ['--w' as string]: `${Math.max(0, p.have) / max * 100}%` }} />
        {p.lowAt > 0 && <u style={{ ['--at' as string]: `${p.lowAt / max * 100}%` }} />}</span></span>}</span></a>; })}</div></>;
}

function Graph({ days, low, name }: { days: One['days']; low: number; name: string }) {
  const values = days.map(d => d.have), W = 600, H = 190;
  const top = Math.max(...values, low, 1), bottom = Math.min(...values, 0);
  const x = (i: number) => 8 + i * (W - 16) / (values.length - 1), y = (n: number) => H - 24 - (n - bottom) / (top - bottom) * (H - 48);
  const line = values.map((n, i) => `${i ? 'L' : 'M'}${x(i)},${y(n)}`).join('');
  return <svg className="graph" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${name} on the shelf over 14 days, from ${values[0]} to ${values.at(-1)}`}>
    <defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity=".28" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
    <path d={`${line}L${x(values.length - 1)},${H - 24}L${x(0)},${H - 24}Z`} fill="url(#fill)" /><path d={line} fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
    {low > 0 && <><line x1="8" x2={W - 8} y1={y(low)} y2={y(low)} stroke="#e9a23b" strokeWidth="2" strokeDasharray="6 6" /><text x="8" y={y(low) - 6}>Low at {low}</text></>}
    <circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r="6" fill="var(--accent)" />
    {days.map((d, i) => d.delivery && <text key={d.day} x={Math.min(W - 30, Math.max(30, x(i)))} y={y(d.have) - 8} textAnchor="middle">Delivery</text>)}
    <text x="8" y={H - 6}>2 weeks ago</text><text x={W - 8} y={H - 6} textAnchor="end">Today</text></svg>;
}

const MOVES: Record<string, [string, string]> = {
  sale: ['basket', 'Sold'], return: ['arrow-u-up-left', 'Returned to shelf'], receipt: ['truck', 'Delivery received'],
  writeoff: ['trash', 'Written off'], adjust: ['sliders-horizontal', 'Adjusted'], count: ['clipboard-text', 'Count corrected'],
};

export function ProductStock({ id, ...props }: Props & { id: string }) {
  const { data, load, send, online, note } = useServer<One>(`/owner/stock/${id}`, props);
  const [low, setLow] = useState<string | null>(null);
  const [adjusting, setAdjusting] = useState(false);
  if (!data) return <><Back />{note}</>;
  const { product: p, soldWeek, days, history } = data;
  const left = soldWeek > 0 && p.have > 0 ? Math.max(1, Math.round(p.have / (soldWeek / 7))) : null;
  async function saveLow(e: FormEvent) {
    e.preventDefault();
    if (await send(`/owner/stock/${id}/low`, { lowAt: Number(low) })) { setLow(null); void load(); }
  }
  return <><div><Back /></div><div className="head-row"><Photo className="thumb" src={p.photo} /><h1>{p.name}</h1>
      <span className="acts"><button disabled={!online} onClick={() => setAdjusting(true)}><Icon name="sliders-horizontal" />Adjust</button></span></div>
    {note}
    <section className="card"><h2>{p.counted ? `${p.have} on the shelf` : 'Not counted yet'}</h2>
      <p className="muted small">{!p.counted ? 'Receive a delivery or check a count, and the number here will mean something.' : left ? `About ${left} day${left === 1 ? '' : 's'} left at this week’s pace.` : 'No sales in the last week to judge by.'}</p>
      {p.counted && <Graph days={days} low={p.lowAt} name={p.name} />}</section>
    <div className="cols"><section className="card"><h2>What moved it</h2><div className="feed">{history.map((h, i) => { const [icon, title] = MOVES[h.kind] ?? ['package', h.kind];
        return <div className={`ev ${h.kind === 'writeoff' ? 'warn' : ''}`} key={i}><span className="ib"><Icon name={icon} /></span>
          <span><b>{title}</b><br /><span className="small muted">{[when(h.at), h.who, h.detail].filter(Boolean).join(' · ')}</span></span><b>{h.qty > 0 ? `+${h.qty}` : `−${-h.qty}`}</b></div>; })}
        {!history.length && <p className="muted">Nothing yet.</p>}</div></section>
      <form className="card stack" onSubmit={e => void saveLow(e)}><h2>Low stock warning</h2>
        <label className="f">Warn me at<input inputMode="numeric" value={low ?? p.lowAt} disabled={!online} onChange={e => setLow(e.target.value.replace(/\D/g, '').slice(0, 6))} /></label>
        <button disabled={!online || low === null || low === ''}>Save</button></form></div>
    {adjusting && <Adjust product={p} onClose={() => setAdjusting(false)} onSave={async (qty, reason) => {
      const ok = await send(`/owner/stock/${id}/adjust`, { qty, reason });
      setAdjusting(false);
      if (ok) void load();
    }} />}
  </>;
}

function Adjust({ product, onSave, onClose }: { product: Product; onSave: (qty: number, reason: string) => Promise<void>; onClose: () => void }) {
  const [way, setWay] = useState(-1);
  const [units, setUnits] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!/^[1-9]\d{0,5}$/.test(units)) return setProblem('Enter how many.');
    if (!reason.trim()) return setProblem('Say why.');
    setBusy(true);
    await onSave(way * Number(units), reason.trim());
  }
  return <Dialog title={`Adjust ${product.name}`} onClose={onClose}><form className="stack" onSubmit={e => void submit(e)} noValidate>
    <p className="muted">The app shows {product.have}. Add or take away; the history is kept.</p>
    <div className="fields"><label className="f">Change<select value={way} onChange={e => setWay(Number(e.target.value))}><option value={-1}>Take away</option><option value={1}>Add</option></select></label>
      <label className="f">How many?<input inputMode="numeric" autoComplete="off" data-focus placeholder="0" value={units} onChange={e => setUnits(e.target.value)} /></label></div>
    <label className="f">Why?<input autoComplete="off" maxLength={80} placeholder="For example, found damaged" value={reason} onChange={e => setReason(e.target.value)} /></label>
    {problem && <span className="err" role="alert">{problem}</span>}
    <button className="primary charge" disabled={busy}>Save</button></form></Dialog>;
}

export function ReceiveStock(props: Props) {
  const { data, send, online, note } = useServer<Stock>('/owner/stock', props);
  // one id for this delivery, so pressing twice adds it once
  const [id] = useState(() => crypto.randomUUID());
  const items: Item[] = data?.products.map(p => ({ id: p.id, name: p.name, photo: p.photo, barcodes: [p.barcode], sizes: p.sizes })) ?? [];
  return <><div><Back /></div><h1>Receive a delivery</h1>{note}
    {data && <Delivery items={items} suggest={[...data.products].sort((a, b) => ORDER[statusOf(a)] - ORDER[statusOf(b)]).map(p => p.id)} disabled={!online} cost={toPesewas}
      onSave={async (lines, supplier, noteNo) => { if (await send('/owner/delivery', { id, supplier, noteNo, lines })) location.hash = '#stock'; }} />}</>;
}

export function CheckCount({ id, ...props }: Props & { id: string }) {
  const { data, send, online, note } = useServer<CountDoc>(`/owner/counts/${id}`, props);
  const [busy, setBusy] = useState(false);
  if (!data) return <><Back />{note}</>;
  const differ = data.lines.filter(l => l.counted !== l.expected);
  async function decide(decision: 'corrected' | 'recount') {
    setBusy(true);
    if (await send(`/owner/counts/${id}`, { decision })) location.hash = '#stock';
    setBusy(false);
  }
  return <><div><Back /></div><div className="narrow stack"><h1>{data.who ?? 'Someone'}’s count</h1>
    <p className="muted">{when(data.at)} · {data.lines.length} product{data.lines.length === 1 ? '' : 's'} counted, {data.lines.length - differ.length} match. Sales made while counting are allowed for.</p>{note}
    <div className="slist">{differ.map(l => <div className="sitem row4" key={l.productId}><Photo className="thumb" src={l.photo} />
      <span><b>{l.name}</b><span className="muted small">Should be {l.expected} · counted {l.counted} · {money(Math.abs(l.expected - l.counted) * l.price)} at selling price</span></span>
      <span className="end"><span className={`diff ${l.counted < l.expected ? 'minus' : 'plus'}`}>{l.counted < l.expected ? `−${l.expected - l.counted}` : `+${l.counted - l.expected}`}</span></span></div>)}</div>
    <div className="row"><button disabled={!online || busy} onClick={() => void decide('recount')}>Ask for a recount</button>
      <button className="primary" disabled={!online || busy} onClick={() => void decide('corrected')}>{differ.length ? 'Correct the stock' : 'Accept the count'}</button></div></div></>;
}
