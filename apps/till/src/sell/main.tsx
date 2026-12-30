import '@fontsource-variable/plus-jakarta-sans';
import '@phosphor-icons/web/bold';
import '@phosphor-icons/web/duotone';
import '../base.css';
import './sell.css';
import '../staff.css';
import '../stock.css';
import '../money.css';
import { Debts } from './debts.tsx';
import { Returns } from './returns.tsx';
import { Keeper, KEEPER_NAV, type KeeperView } from './stock.tsx';
import { CashDialog, CloseShift, Gate, PinCheck } from './staff.tsx';
import { priceSale, sellsAtTill } from '@counter/domain';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { completeSale, db, enrol, loadTill, logEvent, queueLength, type SoldBy, openShift, addCustomer, repay, completeReturn } from '../db.ts';
import { Dialog, Icon, Note, useEnter } from '../ui.tsx';
import { money, Pay, Receipt, taxRows, type Done, type Line } from './pay.tsx';
import { Photo } from './photo.tsx';
import { Update } from './update.tsx';
import { useTill, type Person, type Product, type Size, type State } from './use-till.ts';

/** One cart line: a product as a single piece, or in one of its sizes. */
function lineOf(p: Product, size?: Size, qty = 1): Line {
  return {
    key: size?.id ?? p.id, product_id: p.id, size_id: size?.id ?? null, pieces: size?.pieces ?? 1,
    name: size ? `${p.name} (${size.name})` : p.name, qty, unit_price_pesewas: size?.price_pesewas ?? p.price_pesewas, tax_class: p.tax_class, photo: p.photo,
  };
}

// one browser can hold two tills side by side, each with its own held sale
/** How many products the grid draws at once. */
const TILES = 60;
const HELD = `held-${new URLSearchParams(location.search).get('till') ?? 'till'}`;

function Enrol() {
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    try {
      await enrol(String(new FormData(e.currentTarget).get('code')));
      location.reload(); // starts sync afresh as this till
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  return <form className="enrol card" onSubmit={e => void submit(e)}>
    <label className="f">Enrolment code<input name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} required /></label>
    <button className="primary">Enrol this till</button>
    {error && <Note kind="bad" icon="warning-circle">{error}</Note>}
  </form>;
}

function fly(from: HTMLElement) {
  const photo = from.querySelector('.pic'), to = document.querySelector(matchMedia('(max-width:760px)').matches ? '.cartbar' : '#cart header');
  if (!photo || !to || document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const a = photo.getBoundingClientRect(), b = to.getBoundingClientRect();
  const copy = photo.cloneNode(true) as HTMLElement;
  copy.classList.add('fly');
  Object.assign(copy.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px`, margin: 0 });
  document.body.append(copy);
  copy.animate([{}, { transform: `translate(${b.left + b.width / 2 - a.left - a.width / 2}px, ${b.top + b.height / 2 - a.top - a.height / 2}px) scale(.2)`, opacity: 0 }],
    { duration: 500, easing: 'cubic-bezier(.55,0,1,.45)' }).onfinish = () => copy.remove();
  setTimeout(() => copy.remove(), 1200);
}

function Unit({ line, product, onPick }: { line: Line; product?: Product; onPick: (line: Line, p: Product, size?: Size) => void }) {
  if (!product?.sizes.length) return <span className="muted small">{money(line.unit_price_pesewas)} each</span>;
  return <select aria-label={`Unit for ${product.name}`} value={line.size_id ?? ''} onChange={e => onPick(line, product, product.sizes.find(s => s.id === e.target.value))}>
    <option value="">{product.unit_name || 'Each'}</option>{product.sizes.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>;
}

const DISCOUNT_BPS = 500; // the one discount offered so far: 5%

type Cart = [Line[], (next: Line[] | ((c: Line[]) => Line[])) => void];

/** `me` is who is signed in, or null for a shop with no staff added. */
function Sell({ state, me, cart: [cart, setCart], active }: { state: State; me: Person | null; cart: Cart; active: boolean }) {
  const { products, shop, till, shift } = state;
  // an approval is for the cart as it was: any change to the cart takes it away
  const [approval, setApproval] = useState<{ by: Person; cart: Line[] } | null>(null);
  const approved = approval && approval.cart === cart ? approval.by : null;
  const [approving, setApproving] = useState(false);
  const [held, setHeld] = useState<Line[]>(() => (JSON.parse(localStorage.getItem(HELD) ?? '[]') as Line[]).map(l => ({ ...l, key: l.key ?? l.product_id })));
  const [category, setCategory] = useState('All');
  const [find, setFind] = useState('');
  const [open, setOpen] = useState(false); // the cart, on a phone
  const [dialog, setDialog] = useState<'pay' | 'clear' | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const tiles = useEnter<HTMLDivElement>('.tile', `${category}:${products.length > 0}`);

  const matches = products.filter(p => (category === 'All' || p.category === category) && (p.name.toLowerCase().includes(find.trim().toLowerCase()) || [p.barcode, ...p.sizes.map(s => s.barcode)].includes(find.trim())));
  // a big shop has thousands: drawing them all would freeze a cheap tablet
  const shown = matches.slice(0, TILES);
  const categories = [...new Set(products.map(p => p.category).filter((c): c is string => !!c))].sort();
  const priced = cart.length && shop ? priceSale({ ...shop, lines: cart, date: new Date().toISOString().slice(0, 10), discount: approved ? { percent_bps: DISCOUNT_BPS } : undefined }) : null;
  const by: SoldBy = me ? { staffId: me.id, shiftId: shift?.id, name: me.name, approvedBy: approved?.id, discountBps: approved ? DISCOUNT_BPS : 0 } : {};
  const total = priced?.total_pesewas ?? 0;
  const items = cart.reduce((n, l) => n + l.qty, 0);
  const canSell = !!till && !till.revoked && !!priced;

  const add = (p: Product, size?: Size) => setCart(c => c.some(l => l.key === (size?.id ?? p.id))
    ? c.map(l => l.key === (size?.id ?? p.id) ? { ...l, qty: l.qty + 1 } : l)
    : [...c, lineOf(p, size)]);
  const step = (key: string, by: number) => setCart(c => c.map(l => l.key === key ? { ...l, qty: l.qty + by } : l).filter(l => l.qty > 0));
  /** Sells the same product in another size, joining a line already in that size. */
  const resize = (line: Line, p: Product, size?: Size) => setCart(c => {
    const next = lineOf(p, size, line.qty);
    const other = c.find(l => l.key === next.key && l.key !== line.key);
    return c.filter(l => l !== other).map(l => l.key === line.key ? { ...next, qty: next.qty + (other?.qty ?? 0) } : l);
  });
  /** Enter in the search box: a scanned barcode picks its own size, otherwise the first match. */
  function enterSearch() {
    const typed = find.trim();
    if (!typed) return;
    for (const p of products) {
      const size = p.sizes.find(s => s.barcode === typed);
      if (size || p.barcode === typed) { add(p, size); return setFind(''); }
    }
    if (matches[0]) { add(matches[0]); setFind(''); }
  }
  const hold = (next: Line[]) => { localStorage.setItem(HELD, JSON.stringify(next)); setHeld(next); };
  const resume = !cart.length && held.length > 0;

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!active) return;
      if (e.key === 'F2') { e.preventDefault(); search.current?.focus(); }
      if (e.key === 'F8' && canSell && !dialog && !done) { e.preventDefault(); setDialog('pay'); }
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [canSell, dialog, done, active]);

  return <div className="sell" hidden={!active}>
    <section className="shelf" aria-label="Products">
      <div className="find"><Icon name="magnifying-glass" />
        <label className="sr" htmlFor="find">Search products</label>
        <input id="find" ref={search} type="search" autoComplete="off" spellCheck={false} placeholder="Scan or search products…" value={find} onChange={e => setFind(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') enterSearch(); }} /></div>
      {categories.length > 0 && <div className="tabs" role="group" aria-label="Category">{['All', ...categories].map(c =>
        <button key={c} aria-pressed={c === category} onClick={() => setCategory(c)}><Photo src={(c === 'All' ? products : products.filter(p => p.category === c))[0]?.photo} />{c}</button>)}</div>}
      <div className="tiles" id="products" ref={tiles}>
        {shown.map(p => {
          const count = cart.filter(l => l.product_id === p.id).reduce((n, l) => n + l.qty, 0);
          return <button className="tile" key={p.id} onClick={e => { add(p); if (e.detail) fly(e.currentTarget); }}>
            <Photo className="pic" src={p.photo} />{count > 0 && <span className="count">{count}</span>}
            <span className="name">{p.name}</span>
            <span className="meta"><strong>{money(p.price_pesewas)}</strong><span className="plus"><Icon name="plus" bold /></span></span></button>;
        })}
      </div>
      {matches.length > shown.length && <p className="muted small">Showing {shown.length} of {matches.length}. Search or scan to find the rest.</p>}
      {!matches.length && <div className="empty"><Icon name="magnifying-glass" /><span>{products.length ? 'No product matches. Check the spelling.' : 'Downloading the shop…'}</span></div>}
    </section>

    <button className="primary cartbar" onClick={() => setOpen(true)}><span>{items ? `View sale, ${items} item${items > 1 ? 's' : ''}` : 'Sale is empty'}</span><b>{money(total)}</b></button>

    <aside className={`cart ${open ? 'open' : ''}`} id="cart" aria-label="Current sale">
      <header><h2>Current sale</h2><span>
        <button className="round" aria-label={resume ? 'Resume held sale' : 'Hold sale'} title={resume ? 'Resume held sale' : 'Hold sale'} disabled={!cart.length && !held.length || !!cart.length && !!held.length}
          onClick={() => { if (resume) { setCart(held); hold([]); } else { hold(cart); setCart([]); } }}><Icon name={resume ? 'play' : 'pause'} /></button>
        <button className="round" aria-label="Clear sale" title="Clear sale" disabled={!cart.length} onClick={() => setDialog('clear')}><Icon name="trash" /></button>
        <button className="round close" aria-label="Back to products" onClick={() => setOpen(false)}><Icon name="x" bold /></button></span></header>
      {cart.length ? <ul className="lines">{cart.map(l => <li className="line" key={l.key}>
        <Photo src={l.photo} /><span className="nm">{l.name}</span><span className="amt">{money(l.qty * l.unit_price_pesewas)}</span>
        <span className="ctl"><span className="stepper"><button aria-label={`One less ${l.name}`} onClick={() => step(l.key, -1)}><Icon name="minus" bold /></button>
          <output>{l.qty}</output><button aria-label={`One more ${l.name}`} onClick={() => step(l.key, 1)}><Icon name="plus" bold /></button></span>
          <Unit line={l} product={products.find(p => p.id === l.product_id)} onPick={resize} /></span></li>)}</ul>
        : <div className="lines empty"><Icon name="basket" /><b>Ready for the next customer</b><span>Tap a product, or search for it.</span></div>}
      <div className="foot">
        {priced && priced.taxes.length > 0 && <div>{taxRows(priced, shop!, new Date().toISOString().slice(0, 10)).map(([k, v]) =>
          <div className="sum small muted" key={k}><span>{k}</span><span>{money(v)}</span></div>)}</div>}
        {approved && priced && <div className="sum small"><span>Discount, approved by {approved.name}</span><span>−{money(priced.discount_pesewas)}</span></div>}
        <div className="total"><span className="muted">Total<br /><span className="small">{items} item{items === 1 ? '' : 's'}</span></span><strong id="total">{money(total)}</strong></div>
        {me && <button className="discount" disabled={!canSell || !!approved} onClick={() => setApproving(true)}><Icon name="percent" />Discount</button>}
        <button className="primary charge" disabled={!canSell} onClick={() => setDialog('pay')}>Take payment<Icon name="arrow-right" bold /></button>
      </div>
    </aside>

    {dialog === 'pay' && priced && <Pay lines={cart} priced={priced} by={by} state={state} onClose={() => setDialog(null)}
      onPaid={d => { setDialog(null); setCart([]); setOpen(false); setDone(d); }} />}
    {dialog === 'clear' && <Dialog title="Clear this sale?" onClose={() => setDialog(null)}>
      <p>All items will be removed.</p>
      <div className="row"><button onClick={() => setDialog(null)}>Keep sale</button><button className="primary" onClick={() => { if (me) void logEvent('sale_cleared', me.id, null, total); setCart([]); setDialog(null); setOpen(false); }}>Clear sale</button></div>
    </Dialog>}
    {approving && me && priced && <PinCheck title="Manager approval" people={state.people.filter(p => p.role === 'manager')}
      intro={`${DISCOUNT_BPS / 100}% off this sale. It goes in the activity log.`} onClose={() => setApproving(false)}
      onRight={manager => { setApproving(false); setApproval({ by: manager, cart }); void logEvent('discount', me.id, manager.id, Math.round(priced.gross_pesewas * DISCOUNT_BPS / 10_000)); }} />}
    {done && <Receipt done={done} branch={state.branch} offline={state.sync.state === 'offline'} onClose={() => setDone(null)} />}
  </div>;
}

const ICONS = { synced: 'cloud-check', waiting: 'cloud-arrow-up', offline: 'cloud-slash', problem: 'warning' };

function App() {
  const state = useTill();
  const [dark, setDark] = useState(() => (localStorage.getItem('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark');
  const [mayClear, setMayClear] = useState(false);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);
  // ask the browser not to evict the database, and say so if it refuses
  useEffect(() => { void (async () => setMayClear(!(await navigator.storage.persisted()) && !(await navigator.storage.persist())))(); }, []);
  // who is signed in is not remembered, so a restarted till is a locked till
  const [meId, setMe] = useState<string | null>(null);
  const [view, setView] = useState<'sell' | 'cash' | 'count' | 'returns' | 'debts' | KeeperView>('sell');
  const [justClosed, setJustClosed] = useState(false);
  const cart = useState<Line[]>([]);
  if (!state) return <p className="empty">Opening…</p>;
  const { till, shop, sync, shift } = state;
  // with nobody to sell, a till stays as it was before staff were added
  const staffOn = !!till && !till.revoked && state.people.some(p => sellsAtTill(p.role));
  const me = staffOn ? state.people.find(p => p.id === meId) ?? null : null;
  const lock = () => { setMe(null); setView('sell'); };
  if (justClosed) return <Dialog title="Shift closed" onClose={() => { setJustClosed(false); cart[1]([]); lock(); }}>
    <p>The count and any note go to the owner.</p><button className="primary charge" data-focus onClick={() => { setJustClosed(false); cart[1]([]); lock(); }}>Done</button></Dialog>;
  // nobody sells until they are signed in, with their own drawer open
  const own = !!me && shift?.staff_id === me.id;
  const keeper = me?.role === 'stock_keeper';
  const keeperView = view === 'receive' || view === 'count' || view === 'writeoff' ? view : 'keeper';
  if (staffOn && !(own || keeper || me && shift && view === 'count')) {
    return <Gate state={state} selling={cart[0].length > 0} me={me} branch={state.branch} onSignIn={p => setMe(p.id)} onBack={lock} onCloseOther={() => setView('count')} />;
  }

  return <div className="shell">
    <nav className="nav" aria-label="Screens">
      <span className="logo" aria-hidden="true"><Icon name="storefront" bold /></span>
      {keeper ? KEEPER_NAV.map(([to, icon, label]) => <button key={to} aria-current={keeperView === to ? 'page' : undefined} onClick={() => setView(to)}><Icon name={icon} />{label}</button>) : <>
        <button aria-current={view === 'sell' || view === 'cash' ? 'page' : undefined} onClick={() => setView('sell')}><Icon name="basket" />Sell</button>
        {me && own && <><button aria-current={view === 'returns' ? 'page' : undefined} onClick={() => setView('returns')}><Icon name="arrow-u-up-left" />Returns</button>
          <button aria-current={view === 'debts' ? 'page' : undefined} onClick={() => setView('debts')}><Icon name="notebook" />Credit</button>
          <button onClick={() => setView('cash')}><Icon name="money" />Drawer</button>
          <button aria-current={view === 'count' ? 'page' : undefined} onClick={() => setView('count')}><Icon name="flag-checkered" />Close</button></>}
      </>}
    </nav>
    <div className="stage">
      <header className="top">
        <div className="who"><b>{shop?.name ?? 'Counter'}</b><span className="muted small hide">{[state.branch, till?.code].filter(Boolean).join(' · ')}</span></div>
        <div id="sync" className="sync" data-state={sync.state} role="status"><Icon name={ICONS[sync.state]} /><span>{sync.text}</span></div>
        {me && <><span className="cashier"><span className="face small" aria-hidden="true">{me.name[0]}</span><span className="hide">{me.name}</span></span>
          <button className="round" aria-label="Lock the till" title="Lock the till" onClick={lock}><Icon name="lock-simple" /></button></>}
        <button className="round" aria-label="Switch light or dark" onClick={() => { localStorage.setItem('theme', dark ? 'light' : 'dark'); setDark(!dark); }}><Icon name={dark ? 'sun' : 'moon'} /></button>
      </header>
      <main className="body">
        <div className="banners">
          <Update selling={cart[0].length > 0} />
          {mayClear && till && <Note kind="warn" icon="warning">This browser may clear unsynced sales if it runs low on space. Install the app and sync often.</Note>}
          {state.refused.length > 0 && <div className="note bad" role="alert"><Icon name="warning" />
            <ul id="problems">{state.refused.map(r => <li key={`${r.receipt_no} ${r.reason}`}>{r.receipt_no ?? 'A drawer record'}: {r.reason}</li>)}</ul></div>}
          {till?.revoked && <Enrol />}
        </div>
        {!till ? <Enrol /> : (!me || own) && !keeper && <Sell state={state} me={me} cart={cart} active={view === 'sell' || view === 'cash'} />}
        {keeper && <Keeper state={state} me={me} view={keeperView} onView={setView} />}
        {view === 'returns' && me && own && <Returns state={state} me={me} shiftId={shift!.id} />}
        {view === 'debts' && me && own && <Debts me={me} shiftId={shift!.id} />}
        {view === 'count' && !keeper && me && shift && <CloseShift shift={shift} me={me} offline={sync.state === 'offline'} onClosed={() => setJustClosed(true)} />}
        {view === 'cash' && !keeper && me && shift && <CashDialog shift={shift} me={me} onClose={() => setView('sell')} />}
      </main>
    </div>
  </div>;
}

await db.init();
await loadTill();
createRoot(document.getElementById('app')!).render(<App />);

// for the automated tests and the demo only
Object.assign(window, { counter: { db, completeSale, queueLength, openShift, addCustomer, repay, completeReturn } });
