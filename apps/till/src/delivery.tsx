// What came in, picked from the catalogue: the stock keeper's screen on a till and the owner's.
import { useState, type FormEvent } from 'react';
import { Photo } from './sell/photo.tsx';
import { Icon } from './ui.tsx';

export type Item = { id: string; name: string; photo: string | null; barcodes: (string | null)[]; sizes: { name: string; pieces: number }[] };
export type Received = { productId: string; qty: number; cost: number | null; expires: string | null };
type Picked = { id: string; pieces: number; unit: string; n: number; expires: string | null; cost: string };

export const Stepper = ({ value, label, of, onChange }: { value: number | undefined; label: string; of: string; onChange: (n: number | undefined) => void }) =>
  <div className="stepper"><button type="button" aria-label={`One fewer ${of}`} onClick={() => onChange(Math.max(0, (value ?? 0) - 1))}><Icon name="minus" bold /></button>
    <input inputMode="numeric" autoComplete="off" aria-label={label} value={value ?? ''} onChange={e => { const t = e.target.value.replace(/\D/g, '').slice(0, 6); onChange(t === '' ? undefined : Number(t)); }} />
    <button type="button" aria-label={`One more ${of}`} onClick={() => onChange((value ?? 0) + 1)}><Icon name="plus" bold /></button></div>;

export function Delivery({ items, suggest, disabled, cost, onSave }: {
  items: Item[]; suggest: string[]; disabled?: boolean; cost?: (typed: string) => number | null;
  onSave: (lines: Received[], supplier: string, noteNo: string) => Promise<void>;
}) {
  const [picked, setPicked] = useState<Picked[]>([]);
  const [find, setFind] = useState('');
  const [supplier, setSupplier] = useState('');
  const [noteNo, setNoteNo] = useState('');
  const [busy, setBusy] = useState(false);
  const typed = find.trim().toLowerCase();
  const matches = typed ? items.filter(p => p.name.toLowerCase().includes(typed) || p.barcodes.includes(find.trim())).slice(0, 6) : [];
  const offered = typed ? matches : suggest.map(id => items.find(p => p.id === id)!).filter(p => p && !picked.some(x => x.id === p.id)).slice(0, 4);
  const change = (id: string, next: Partial<Picked>) => setPicked(all => all.map(x => (x.id === id ? { ...x, ...next } : x)));
  function add(p: Item) {
    setFind('');
    // a delivery usually comes in the largest size the shop sells
    const size = p.sizes[0];
    setPicked(all => all.some(x => x.id === p.id) ? all.map(x => (x.id === p.id ? { ...x, n: x.n + 1 } : x))
      : [...all, { id: p.id, pieces: size?.pieces ?? 1, unit: size?.name ?? 'Each', n: 1, expires: null, cost: '' }]);
  }
  const units = picked.reduce((s, x) => s + x.n * x.pieces, 0);
  const costs = picked.map(x => (x.cost.trim() ? cost!(x.cost) : null));
  const badCost = picked.some((x, i) => x.cost.trim() && costs[i] === null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !units || badCost) return;
    setBusy(true);
    await onSave(picked.filter(x => x.n).map(x => ({ productId: x.id, qty: x.n * x.pieces,
      // kept as the cost of all that came in on this line
      cost: x.cost.trim() ? cost!(x.cost)! * x.n : null, expires: x.expires || null })), supplier.trim(), noteNo.trim());
    setBusy(false);
  }
  return <form className="cols" onSubmit={e => void submit(e)} noValidate>
    <section className="stack"><input autoComplete="off" aria-label="Scan or search a product" placeholder="Scan or search a product…" value={find} onChange={e => setFind(e.target.value)}
      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); const exact = items.find(p => p.barcodes.includes(find.trim())); if (exact ?? matches[0]) add(exact ?? matches[0]!); } }} />
      <div className="chips">{offered.map(p => <button type="button" key={p.id} onClick={() => add(p)}><Icon name="plus" bold /> {p.name}</button>)}</div>
      <div className="slist">{picked.map(x => { const p = items.find(i => i.id === x.id)!; return <div className="sitem receive" key={x.id}>
        <Photo className="thumb" src={p.photo} /><span><b>{p.name}</b><span className="muted small">{x.pieces > 1 ? `${x.n} × ${x.unit} of ${x.pieces} = ${x.n * x.pieces} units` : `${x.n} unit${x.n === 1 ? '' : 's'}`}</span></span>
        <span className="end qty">{p.sizes.length > 0 && <select aria-label={`Unit for ${p.name}`} value={x.pieces} onChange={e => {
            const size = p.sizes.find(s => s.pieces === Number(e.target.value));
            change(x.id, { pieces: size?.pieces ?? 1, unit: size?.name ?? 'Each' });
          }}>{p.sizes.map(s => <option key={s.pieces} value={s.pieces}>{s.name}</option>)}<option value={1}>Each</option></select>}
          <Stepper value={x.n} label={`How many of ${p.name}`} of={p.name} onChange={n => change(x.id, { n: n ?? 0 })} />
          <button type="button" className="round" aria-label={`Remove ${p.name}`} onClick={() => setPicked(all => all.filter(y => y.id !== x.id))}><Icon name="x" bold /></button></span>
        <div className="extra">{x.expires === null ? <button type="button" onClick={() => change(x.id, { expires: '' })}><Icon name="calendar-blank" /> Add expiry date</button>
          : <label className="f">Expires<input type="date" value={x.expires} onChange={e => change(x.id, { expires: e.target.value })} /></label>}
          {cost && <label className="f">Cost per {x.pieces > 1 ? x.unit.toLowerCase() : 'unit'} (GH₵), if you know it<input inputMode="decimal" autoComplete="off" placeholder="0.00" value={x.cost} onChange={e => change(x.id, { cost: e.target.value })} /></label>}</div>
      </div>; })}</div></section>
    <section className="card stack side"><label className="f">Supplier<input autoComplete="off" maxLength={80} placeholder="Optional" value={supplier} onChange={e => setSupplier(e.target.value)} /></label>
      <label className="f">Delivery note number<input autoComplete="off" maxLength={80} placeholder="Optional" value={noteNo} onChange={e => setNoteNo(e.target.value)} /></label>
      <div className="kv"><span className="muted">Units coming in</span><b className="due">{units}</b></div>
      {badCost && <span className="err" role="alert">A cost is not an amount of money.</span>}
      <button className="primary charge" disabled={!units || busy || badCost || disabled}><Icon name="check" />Add to stock</button></section>
  </form>;
}
