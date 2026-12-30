// The product list and one product (approved mock-up, pos-brief/mockups/products.html).
import { toPesewas, type TaxClass } from '@counter/domain';
import { useState, type FormEvent } from 'react';
import { Dialog, Icon, Note, useEnter, useOnline } from '../ui.tsx';

export type Size = { id?: string; name: string; pieces: number; price: number; barcode: string | null };
export type Product = {
  id: string; name: string; category: string; taxClass: TaxClass; unitName: string; price: number;
  barcode: string | null; photo: string | null; active: boolean; sizes: Size[];
};
export const money = (p: number) => 'GH₵' + Math.floor(p / 100).toLocaleString('en-GH') + '.' + String(p % 100).padStart(2, '0');
export const Pic = ({ src }: { src: string | null }) =>
  <span className="ph-box pic" style={src ? { backgroundImage: `url("${encodeURI(decodeURI(src))}")` } : undefined}>{!src && <Icon name="camera" />}</span>;

export function Products({ products, vat, ready, post, onImport, filter, setFilter }: {
  products: Product[]; vat: boolean; ready: boolean; post: (path: string, body: object) => Promise<string | null>;
  onImport: () => void; filter: string; setFilter: (f: string) => void;
}) {
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<Product | 'new' | null>(null);
  const online = useOnline();
  const ref = useEnter<HTMLDivElement>('.good', ready);
  const noPhoto = products.filter(p => !p.photo).length;
  const categories = [...new Set(products.map(p => p.category).filter(Boolean))].sort();
  const tabs = ['All', ...categories, ...(noPhoto ? ['No photo'] : []), ...(products.some(p => !p.active) ? ['Hidden'] : [])];
  const chosen = tabs.includes(filter) ? filter : 'All';
  const q = find.trim().toLowerCase();
  const shown = products.filter(p => (chosen === 'All' || (chosen === 'No photo' ? !p.photo : chosen === 'Hidden' ? !p.active : p.category === chosen))
    && (p.name.toLowerCase().includes(q) || [p.barcode, ...p.sizes.map(s => s.barcode)].includes(q)));
  const add = <button className="primary" disabled={!online || !ready} onClick={() => setOpen('new')}><Icon name="plus" bold />Add a product</button>;

  return <>
    <div className="head-row"><h1>Products <span className="muted">{ready && products.length}</span></h1>
      <span className="acts"><button disabled={!online || !ready} onClick={onImport}><Icon name="file-arrow-up" />Import</button>{add}</span></div>
    {ready && !products.length ? <div className="card narrow done"><Icon name="package" /><h2>Add what you sell</h2>
      <p className="muted">Bring your list in from a spreadsheet, or add products one at a time.</p></div> : <>
      <div className="find"><Icon name="magnifying-glass" /><label className="sr" htmlFor="find">Search by name or barcode</label>
        <input id="find" type="search" autoComplete="off" placeholder="Search by name or barcode…" value={find} onChange={e => setFind(e.target.value)} /></div>
      <div className="tabs" role="group" aria-label="Show">{tabs.map(c =>
        <button key={c} aria-pressed={c === chosen} onClick={() => setFilter(c)}>{c}{c === 'No photo' && ` (${noPhoto})`}</button>)}</div>
      <div className="goods" ref={ref}>{shown.map(p => <button className={`good ${p.active ? '' : 'hidden'}`} key={p.id} onClick={() => setOpen(p)}>
        <Pic src={p.photo} />
        <span className="name">{p.name}</span><span className="sub muted small">{p.category || 'No category'} · {p.sizes.length ? `${p.sizes.length + 1} sizes` : p.unitName === 'Each' ? 'each' : `per ${p.unitName.toLowerCase()}`}</span>
        <strong>{money(p.price)}</strong>{!p.active && <span className="chip warn">Not on tills</span>}</button>)}
        {ready && !shown.length && <p className="empty"><Icon name="magnifying-glass" /><span>No product matches.</span></p>}</div></>}
    {open && <Editor product={open === 'new' ? null : open} categories={categories} vat={vat} post={post} onClose={() => setOpen(null)} />}
  </>;
}

type Row = { key: number; id?: string; name: string; pieces: string; price: string; barcode: string };
let rowKey = 0;
const row = (name: string, pieces: number, price: number | null, barcode: string | null, id?: string): Row =>
  ({ key: rowKey++, id, name, pieces: String(pieces), price: price === null ? '' : (price / 100).toFixed(2), barcode: barcode ?? '' });

/** Made small before it is sent: a phone photo is far larger than a till needs. */
async function shrink(file: File) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 640 / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(image.width * scale) || 1, height: Math.round(image.height * scale) || 1 });
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

function Editor({ product: p, categories, vat, post, onClose }:
  { product: Product | null; categories: string[]; vat: boolean; post: (path: string, body: object) => Promise<string | null>; onClose: () => void }) {
  const [name, setName] = useState(p?.name ?? '');
  const [category, setCategory] = useState(p?.category ?? '');
  const [tax, setTax] = useState<TaxClass>(p?.taxClass ?? 'standard');
  const [rows, setRows] = useState<Row[]>(() => [row(p?.unitName ?? '', 1, p?.price ?? null, p?.barcode ?? null), ...(p?.sizes ?? []).map(s => row(s.name, s.pieces, s.price, s.barcode, s.id))]);
  const [photo, setPhoto] = useState<string>();
  const [reading, setReading] = useState(false); // a phone photo takes a moment to make small
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const off = busy || reading || !online;
  const set = (key: number, field: keyof Row, value: string) => setRows(all => all.map(r => r.key === key ? { ...r, [field]: value } : r));
  const badPrice = (r: Row) => toPesewas(r.price) === null;
  const badPieces = (r: Row, i: number) => i > 0 && !/^[1-9]\d{0,4}$/.test(r.pieces);
  const badSize = (r: Row, i: number) => i > 0 && !r.name.trim();

  async function send(path: string, body: object) {
    setBusy(true);
    setProblem('');
    const wrong = await post(path, body);
    setBusy(false);
    if (wrong) setProblem(wrong); else onClose();
  }
  function save(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!name.trim() || rows.some((r, i) => badPrice(r) || badPieces(r, i) || badSize(r, i))) return;
    const [first, ...others] = rows;
    void send(p ? `/owner/products/${p.id}` : '/owner/products', {
      name, category, taxClass: tax, unitName: first!.name.trim() || 'Each', price: toPesewas(first!.price), barcode: first!.barcode.trim() || null, photo,
      sizes: others.map(r => ({ id: r.id, name: r.name, pieces: Number(r.pieces), price: toPesewas(r.price), barcode: r.barcode.trim() || null })),
    });
  }
  const shown = photo ?? p?.photo;

  return <Dialog title={p ? 'Edit product' : 'New product'} onClose={onClose} wide>
    <form className="editor" onSubmit={save} noValidate>
      <div className="shoot"><div className="frame" style={shown ? { backgroundImage: `url("${shown}")` } : undefined}>
          {!shown && <><Icon name="image" /><span>No photo yet. The till shows a basket instead.</span></>}</div>
        <label><Icon name="camera" /><span aria-hidden="true">{shown ? 'Change photo' : 'Take or choose a photo'}</span>
          <input type="file" accept="image/*" aria-label="Photo" onChange={e => {
            const file = e.target.files?.[0];
            if (!file) return;
            setReading(true);
            void shrink(file).then(setPhoto, () => setProblem('That file is not a photo this device can read.')).finally(() => setReading(false));
          }} /></label></div>
      <div className="stack">
        <div><label className="f">Name<input value={name} onChange={e => setName(e.target.value)} autoComplete="off" maxLength={80} placeholder="Cooking oil 1L" data-focus={p ? undefined : true} aria-invalid={tried && !name.trim()} /></label>
          {tried && !name.trim() && <span className="err" role="alert">Give the product a name.</span>}</div>
        <div className="two"><label className="f">Category<input value={category} onChange={e => setCategory(e.target.value)} list="cats" autoComplete="off" maxLength={40} placeholder="Food" />
            <datalist id="cats">{categories.map(c => <option key={c}>{c}</option>)}</datalist></label>
          {vat && <label className="f">Tax<select value={tax} onChange={e => setTax(e.target.value as TaxClass)}>
            <option value="standard">Standard: VAT and levies</option><option value="exempt">Exempt</option><option value="zero">Zero rated</option></select></label>}</div>
        {rows.map((r, i) => <div className="unit" key={r.key}>
          <label className="n">{i ? 'Size name' : 'Sold as'}<input value={r.name} onChange={e => set(r.key, 'name', e.target.value)} autoComplete="off" maxLength={20} placeholder={i ? 'Carton…' : 'Bottle, bag, each…'} aria-invalid={tried && badSize(r, i)} /></label>
          <label>Pieces in it<input value={r.pieces} onChange={e => set(r.key, 'pieces', e.target.value)} inputMode="numeric" autoComplete="off" readOnly={!i} aria-invalid={tried && badPieces(r, i)} /></label>
          <label>Price (GH₵)<input value={r.price} onChange={e => set(r.key, 'price', e.target.value)} inputMode="decimal" autoComplete="off" placeholder="0.00" aria-invalid={tried && badPrice(r)} /></label>
          <label className="code">Barcode<input value={r.barcode} onChange={e => set(r.key, 'barcode', e.target.value)} autoComplete="off" maxLength={40} placeholder="Scan or type, if it has one"
            onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); /* a scanner presses Enter */ }} /></label>
          {i > 0 && <button type="button" className="drop" onClick={() => setRows(all => all.filter(x => x.key !== r.key))}>Remove this size</button>}
        </div>)}
        {rows.length < 11 && <button type="button" className="add-unit" onClick={() => setRows(all => [...all, row('', 12, null, null)])}>Add another size, such as a carton</button>}
        {tried && rows.some(badPrice) && <span className="err" role="alert">Each size needs a price, such as 12 or 12.50.</span>}
        {tried && rows.some((r, i) => badPieces(r, i) || badSize(r, i)) && <span className="err" role="alert">Give each size a name and how many pieces it holds.</span>}
        {p && <p className="muted small">Tills get a new price the next time they are online. Past sales keep the old one.</p>}
        {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}
        <div className="row">{p && <button type="button" disabled={off} onClick={() => void send(`/owner/products/${p.id}/active`, { active: !p.active })}>{p.active ? 'Take off tills' : 'Put back on tills'}</button>}
          <button className="primary" disabled={off}>Save</button></div>
      </div>
    </form>
  </Dialog>;
}
