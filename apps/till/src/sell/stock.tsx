// The stock keeper's screens. All of it works with no internet.
import { stockStatus, WRITE_OFF_REASONS } from '@counter/domain';
import { useEffect, useState, type FormEvent } from 'react';
import { db, saveStock } from '../db.ts';
import { Delivery, Stepper, type Item } from '../delivery.tsx';
import { Dialog, Icon, Note, useEnter } from '../ui.tsx';
import { Photo } from './photo.tsx';
import type { Person, Product, State } from './use-till.ts';

export type KeeperView = 'keeper' | 'receive' | 'count' | 'writeoff';
export const KEEPER_NAV = [['keeper', 'package', 'Stock'], ['receive', 'truck', 'Receive'], ['count', 'clipboard-text', 'Count'], ['writeoff', 'trash', 'Write off']] as const;

type Level = { id: string; have: number; counted: number };
const item = (p: Product): Item => ({ id: p.id, name: p.name, photo: p.photo, barcodes: [p.barcode, ...p.sizes.map(s => s.barcode)],
  sizes: p.sizes.filter(s => s.pieces > 1).sort((a, b) => b.pieces - a.pieces) });

export function Keeper({ state, me, view, onView }: { state: State; me: Person; view: KeeperView; onView: (v: KeeperView) => void }) {
  const offline = state.sync.state === 'offline';
  const [levels, setLevels] = useState<Level[]>([]);
  const [recount, setRecount] = useState(false);
  const [told, setTold] = useState<[string, string] | null>(null);
  const tasks = useEnter<HTMLDivElement>('.task', view);
  useEffect(() => {
    if (view !== 'keeper') return;
    void db.getAll<Level>(`SELECT product_id AS id, sum(qty) AS have, max(kind IN ('receipt', 'count', 'adjust')) AS counted FROM stock_movement GROUP BY product_id`).then(setLevels);
    void db.getOptional(`SELECT 1 FROM stock_count_decision k JOIN stock_doc d ON d.id = k.doc_id WHERE k.decision = 'recount' AND d.staff_id = ?
      AND NOT EXISTS (SELECT 1 FROM stock_doc n WHERE n.kind = 'count' AND n.staff_id = d.staff_id AND n.device_time > d.device_time)`, [me.id]).then(r => setRecount(!!r));
  }, [view, state]);

  const low = state.products.flatMap(p => {
    const l = levels.find(x => x.id === p.id);
    const status = stockStatus(l?.have ?? 0, p.low_at ?? 0, !!l?.counted);
    return status === 'low' || status === 'out' ? [{ p, have: l!.have }] : [];
  });
  const saved = (title: string, text: string) => setTold([title, text]);
  const done = () => { setTold(null); onView('keeper'); };
  const waits = offline && <Note kind="warn" icon="cloud-slash">No internet. This is saved on the till and sent later.</Note>;

  return <div className="work">
    {view === 'keeper' && <div className="stack"><h1>Stock</h1>{offline && <Note kind="warn" icon="cloud-slash">No internet. You can still receive and count.</Note>}
      {recount && <Note kind="warn" icon="clipboard-text">The owner asked for a recount.</Note>}
      <div className="tasks" ref={tasks}>{([['receive', 'truck', 'Receive a delivery', 'Scan or pick what came in'], ['count', 'clipboard-text', 'Count the shelves', 'All of it, or one section'], ['writeoff', 'trash', 'Write off', 'Damaged, expired or used in the shop']] as const)
        .map(([to, icon, title, text]) => <button className="task" key={to} onClick={() => onView(to)}><Icon name={icon} /><b>{title}</b><span>{text}</span></button>)}</div>
      <h2>Running low <span className="muted">{low.length}</span></h2>
      <div className="slist">{low.map(({ p, have }) => <div className="sitem" key={p.id}><Photo className="thumb" src={p.photo} /><span><b>{p.name}</b><span className="muted small">Tell the owner or reorder</span></span>
        <span className="end"><span className="chip warn">{have > 0 ? `${have} left` : 'None left'}</span></span></div>)}</div>
      {!low.length && <p className="muted">Nothing is running low.</p>}</div>}
    {view === 'receive' && <div className="stack"><h1>Receive a delivery</h1>{waits}
      <Delivery items={state.products.map(item)} suggest={low.map(l => l.p.id).concat(state.products.map(p => p.id))} onSave={async (lines, supplier, noteNo) => {
        await saveStock('delivery', me.id, lines.map(l => ({ product_id: l.productId, qty: l.qty, expires: l.expires })), { supplier, note_no: noteNo });
        saved('Added to stock', 'The delivery is recorded with your name and the time.');
      }} /></div>}
    {view === 'count' && <Count state={state} waits={waits} onSend={async lines => { await saveStock('count', me.id, lines); saved('Count sent', 'The owner checks any difference before stock changes.'); }} />}
    {view === 'writeoff' && <WriteOff state={state} waits={waits} onSave={async (product_id, qty, reason) => {
      await saveStock('writeoff', me.id, [{ product_id, qty }], { reason });
      saved('Written off', 'It is in the activity log with your name.');
    }} />}
    {told && <Dialog title={told[0]} onClose={done}><p>{told[1]}</p><button className="primary charge" data-focus onClick={done}>Done</button></Dialog>}
  </div>;
}

function Count({ state, waits, onSend }: { state: State; waits: React.ReactNode; onSend: (lines: { product_id: string; qty: number }[]) => Promise<void> }) {
  const [seen, setSeen] = useState<Record<string, number | undefined>>({});
  const [section, setSection] = useState('Everything');
  const [busy, setBusy] = useState(false);
  const sections = ['Everything', ...new Set(state.products.map(p => p.category).filter((c): c is string => !!c))];
  const lines = state.products.flatMap(p => (seen[p.id] === undefined ? [] : [{ product_id: p.id, qty: seen[p.id]! }]));
  return <div className="narrow stack"><h1>Count the shelves</h1><p className="muted">Count what you see. The till does not show what it expects, so the count stays honest.</p>{waits}
    <div className="chips" role="group" aria-label="Section">{sections.map(s => <button key={s} aria-pressed={s === section} onClick={() => setSection(s)}>{s}</button>)}</div>
    <div className="slist">{state.products.filter(p => section === 'Everything' || p.category === section).map(p => <div className="sitem row4" key={p.id}><Photo className="thumb" src={p.photo} />
      <span><b>{p.name}</b><span className="muted small">{seen[p.id] === undefined ? 'Not counted' : 'Counted'}</span></span>
      <span className="end"><Stepper value={seen[p.id]} label={`${p.name} counted`} of={p.name} onChange={n => setSeen(all => ({ ...all, [p.id]: n }))} /></span></div>)}</div>
    <button className="primary charge" disabled={!lines.length || busy} onClick={() => { setBusy(true); void onSend(lines); }}>Send count, {lines.length} of {state.products.length} products</button></div>;
}

function WriteOff({ state, waits, onSave }: { state: State; waits: React.ReactNode; onSave: (productId: string, qty: number, reason: string) => Promise<void> }) {
  const [product, setProduct] = useState('');
  const [units, setUnits] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!product) return setProblem('Choose a product.');
    if (!/^[1-9]\d{0,5}$/.test(units)) return setProblem('Enter how many.');
    if (!reason) return setProblem('Choose why.');
    setProblem('');
    await onSave(product, Number(units), reason);
    setUnits('');
  }
  return <div className="narrow stack"><h1>Write off</h1><p className="muted">For stock that left the shelf without being sold.</p>{waits}
    <form className="card stack" onSubmit={e => void submit(e)} noValidate>
      <label className="f">Product<select value={product} onChange={e => setProduct(e.target.value)}><option value="">Choose…</option>{state.products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="f">How many units?<input inputMode="numeric" autoComplete="off" placeholder="0" value={units} onChange={e => setUnits(e.target.value)} /></label>
      <b>Why?</b><div className="chips">{WRITE_OFF_REASONS.map(r => <button type="button" key={r} aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}</div>
      {problem && <span className="err" role="alert">{problem}</span>}
      <button className="primary charge">Write off</button></form></div>;
}
