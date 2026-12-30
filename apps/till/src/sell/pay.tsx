// Taking payment (cash, MoMo, card, credit, or a mix), then the receipt. Approved mock-up: pos-brief/mockups/money.html.
import { creditCheck, momoNumber, NETWORKS, networkOf, ratesOn, toPesewas, type Network, type PricedSale } from '@counter/domain';
import { useEffect, useState, type FormEvent } from 'react';
import { uuidv7 } from 'uuidv7';
import { addCustomer, completeSale, customers, momoAsk, momoCode, MomoRefused, momoStatus, type CartLine, type Customer, type Momo, type SoldBy, type Tender } from '../db.ts';
import { Dialog, Icon, Note } from '../ui.tsx';
import { Photo } from './photo.tsx';
import { CustomerRow, dueText } from './customer.tsx';
import { PinCheck } from './staff.tsx';
import type { Person, Shop, State } from './use-till.ts';

export type Line = CartLine & { key: string; photo: string | null };
export type Done = Awaited<ReturnType<typeof completeSale>> & { lines: Line[]; priced: PricedSale; customer?: string };

export const money = (p: number) => 'GH₵' + Math.floor(p / 100).toLocaleString('en-GH') + '.' + String(p % 100).padStart(2, '0');
const NAMES = { NHIL: 'NHIL', GETFUND: 'GETFund', VAT: 'VAT' };

/** "VAT 15%" and so on, from the rates in force, with the amounts from the priced sale. */
export function taxRows(priced: PricedSale, shop: Shop, date: string): [string, number][] {
  if (!priced.taxes.length) return [];
  const rates = ratesOn(shop.rates, date);
  return [['Before tax', priced.base_pesewas], ...priced.taxes.map(t => {
    const rate = rates.find(r => r.tax_class === 'standard' && r.code === t.code);
    return [`${NAMES[t.code]}${rate ? ` ${rate.bps / 100}%` : ''}`, t.amount_pesewas] as [string, number];
  })];
}

type Method = Tender['method'];
type Request = { id: string; amount: number; phone: string; network: Network } & Momo;
const METHODS = [['cash', 'money', 'Cash'], ['momo', 'device-mobile', 'MoMo'], ['card', 'credit-card', 'Card'], ['credit', 'notebook', 'Credit']] as const;
const NAME = { cash: 'Cash', momo: 'MoMo', card: 'Card', credit: 'Credit' };
export const paidAs = (p: Pick<Tender, 'method' | 'confirmed'>) =>
  p.method === 'momo' ? `MoMo, ${p.confirmed ? 'confirmed' : 'not verified'}` : p.method === 'credit' ? 'On credit' : NAME[p.method];

export function Pay({ lines, priced, by, state, onPaid, onClose }:
  { lines: Line[]; priced: PricedSale; by: SoldBy; state: State; onPaid: (done: Done) => void; onClose: () => void }) {
  const total = priced.total_pesewas;
  const offline = state.sync.state === 'offline';
  const [method, setMethod] = useState<Method>('cash');
  const [split, setSplit] = useState(false);
  const [parts, setParts] = useState<Tender[]>([]);
  const due = total - parts.reduce((n, p) => n + p.amount_pesewas, 0);
  const [typed, setTyped] = useState('');
  const [fresh, setFresh] = useState(true); // the first key replaces the suggested amount
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const [request, setRequest] = useState<Request | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [buyer, setBuyer] = useState<string | undefined>();

  const amount = typed === '' && fresh ? due : toPesewas(typed);
  const shown = typed === '' && fresh ? (due / 100).toFixed(2) : typed;
  /** Cash may be more than is owed, and gives change. The rest may not. */
  const usable = amount !== null && amount > 0 && (method === 'cash' ? split || amount >= due : amount <= due);
  const set = (text: string) => { setTyped(text); setFresh(false); };
  const reset = (m: Method) => { setMethod(m); setTyped(''); setFresh(true); setProblem(''); };
  function key(k: string) {
    if (k === 'del') return set(shown.slice(0, -1));
    const next = (fresh ? '' : typed) + k;
    if (/^\d*(\.\d{0,2})?$/.test(next)) set(next);
  }

  async function save(tenders: Tender[], customerId = buyer, approvedBy = by.approvedBy) {
    setSaving(true);
    setProblem('');
    try {
      // the sale leaves the screen only after it is committed to this till's database
      const done = await completeSale(lines, tenders, { ...by, customerId, approvedBy });
      const name = customerId ? (await customers()).find(c => c.id === customerId)?.name : undefined;
      onPaid({ ...done, lines, priced, customer: name });
    } catch (e) {
      setProblem(`Sale not saved: ${e instanceof Error ? e.message : e}`);
      setSaving(false);
    }
  }
  /** Takes one payment, and saves the sale once it is all covered. */
  async function add(part: Tender, customerId = buyer, approvedBy = by.approvedBy) {
    if (saving) return;
    const next = [...parts, part];
    setParts(next);
    setBuyer(customerId);
    setRequest(null);
    if (next.reduce((n, p) => n + p.amount_pesewas, 0) >= total) return save(next, customerId, approvedBy);
    reset('cash');
  }
  // money already confirmed by MoMo must not be dropped by closing the window
  const held = parts.filter(p => p.confirmed).reduce((n, p) => n + p.amount_pesewas, 0);
  const close = () => { if (saving) return; if (request && request.status !== 'failed' || held) setLeaving(true); else onClose(); };

  if (leaving) return <Dialog title={request ? 'Stop waiting?' : 'Close without saving?'} onClose={() => setLeaving(false)}>
    <Note kind="warn" icon="warning">{request
      ? 'The customer may still approve this request. If the money arrives later, the owner sees it under MoMo and can give it back.'
      : `This customer has already paid ${money(held)} by MoMo. Closing leaves it with no sale.`}</Note>
    <button className="primary charge" data-focus onClick={() => setLeaving(false)}>{request ? 'Keep waiting' : 'Keep the sale'}</button>
    <button onClick={() => { setLeaving(false); if (request) { setRequest(null); reset('momo'); } else onClose(); }}>{request ? 'Stop and choose another way' : 'Close anyway'}</button>
  </Dialog>;

  if (request) return <Waiting request={request} onChange={setRequest} onClose={close}
    onPaid={() => void add({ method: 'momo', amount_pesewas: request.amount, reference: request.id, confirmed: true })}
    onOther={m => { setRequest(null); reset(m); }} />;

  const amountField = split && <label className="f">Amount by {NAME[method]}
    <input className="tender" inputMode="decimal" autoComplete="off" value={shown} onFocus={e => e.target.select()} onChange={e => set(e.target.value)} /></label>;

  return <Dialog title="Payment" onClose={close} wide>
    <div className="pay">
      <section className="order"><h2>Order</h2>
        <div className="items">{lines.map(l => <div className="item" key={l.key}><Photo src={l.photo} />
          <span>{l.name}<br /><span className="muted small">{l.qty} × {money(l.unit_price_pesewas)}</span></span><b>{money(l.qty * l.unit_price_pesewas)}</b></div>)}
          {priced.discount_pesewas > 0 && <div className="sum"><span>Discount</span><span>−{money(priced.discount_pesewas)}</span></div>}</div>
        <div className="dueblock"><p className="muted">Amount due</p><p className="due">{money(total)}</p></div></section>
      <div className="stack">
        <div className="methods" role="group" aria-label="How they are paying">{METHODS.map(([m, icon, name]) =>
          <button type="button" key={m} aria-pressed={m === method} disabled={m === 'credit' && parts.some(p => p.method === 'credit')} onClick={() => reset(m)}><Icon name={icon} />{name}</button>)}</div>
        {parts.length > 0 && <div className="paylist">{parts.map((p, i) => <div key={i}><Icon name={METHODS.find(m => m[0] === p.method)![1]} /><span>{paidAs(p)}</span><b>{money(p.amount_pesewas)}</b>
          {!p.confirmed && <button type="button" aria-label={`Remove ${NAME[p.method]}`} onClick={() => setParts(parts.filter((_, n) => n !== i))}><Icon name="x" bold /></button>}</div>)}</div>}
        {parts.length > 0 && due > 0 && <div className="change"><span>Still to pay</span><strong>{money(due)}</strong></div>}
        {due <= 0 ? <button className="primary charge" disabled={saving} onClick={() => void save(parts)}><Icon name="check" bold />Save sale</button>
          : method === 'cash' ? <form className="stack" onSubmit={e => { e.preventDefault(); if (usable) void add({ method: 'cash', amount_pesewas: amount! }); }}>
            <label className="f"><span className="sr">Cash received</span>
              <input className="tender" inputMode="decimal" autoComplete="off" data-focus value={shown} onFocus={e => e.target.select()} onChange={e => set(e.target.value)} /></label>
            <div className="row">{[...new Set([due, ...[1000, 5000, 20000].map(n => Math.ceil(due / n) * n)])].map((v, i) =>
              <button type="button" key={v} onClick={() => set((v / 100).toFixed(2))}>{i ? money(v).replace('.00', '') : 'Exact'}</button>)}</div>
            <div className="keys">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'].map(k =>
              <button type="button" key={k} aria-label={k === 'del' ? 'Delete' : undefined} onClick={() => key(k)}>{k === 'del' ? <Icon name="backspace" bold /> : k}</button>)}</div>
            {!(split && amount !== null && amount < due) && <div className="change"><span>{amount !== null && amount < due ? 'Still to pay' : 'Change'}</span><strong>{money(amount === null ? 0 : Math.abs(amount - due))}</strong></div>}
            <button className="primary charge" disabled={!usable || saving}><Icon name="check" bold />{split && amount !== null && amount < due ? 'Add this cash' : 'Complete sale'}</button></form>
          : method === 'card' ? <Card key="card" field={amountField} ready={usable && !saving} onDone={reference => void add({ method: 'card', amount_pesewas: amount!, reference })} />
          : method === 'momo' ? <MomoForm field={amountField} amount={usable ? amount! : null} offline={offline} onSent={setRequest}
              onByHand={reference => void add({ method: 'momo', amount_pesewas: amount!, reference })} />
          : <Credit field={amountField} amount={usable ? amount! : null} by={by} people={state.people}
              onTake={(customerId, approvedBy) => void add({ method: 'credit', amount_pesewas: amount! }, customerId, approvedBy)} />}
        {!split && due > 0 && <button type="button" className="ic" onClick={() => setSplit(true)}><Icon name="arrows-split" />Pay in two ways</button>}
        {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}
      </div>
    </div>
  </Dialog>;
}

function Card({ field, ready, onDone }: { field: React.ReactNode; ready: boolean; onDone: (reference: string) => void }) {
  const [reference, setReference] = useState('');
  return <form className="stack" onSubmit={e => { e.preventDefault(); if (ready) onDone(reference.trim()); }}>{field}
    <label className="f">Reference on the card slip<input autoComplete="off" maxLength={60} placeholder="Optional" value={reference} onChange={e => setReference(e.target.value)} /></label>
    <Note icon="credit-card">Take the payment on your card machine first.</Note>
    <button className="primary charge" disabled={!ready}><Icon name="check" bold />Card approved</button></form>;
}

/** Sends a request to the customer's phone. With no internet, or if asked, the ID is typed in instead. */
function MomoForm({ field, amount, offline, onSent, onByHand }:
  { field: React.ReactNode; amount: number | null; offline: boolean; onSent: (r: Request) => void; onByHand: (reference: string) => void }) {
  const [hand, setHand] = useState(false);
  const [phone, setPhone] = useState('');
  const [picked, setPicked] = useState<Network | null>(null);
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const number = momoNumber(phone);
  const network = picked ?? (number ? networkOf(number) : null);
  async function send(e: FormEvent) {
    e.preventDefault();
    if (!number || !network || amount === null || busy) return;
    setBusy(true);
    setProblem('');
    const request = { id: uuidv7(), amount, phone: number, network, status: 'pending' as const, message: '' };
    try {
      onSent({ ...request, ...await momoAsk(request.id, amount, number, network) });
    } catch (e) {
      // no clear answer: the request may have gone, so wait for it rather than send a second
      if (!(e instanceof MomoRefused)) return onSent(request);
      setProblem(e.message);
      setBusy(false);
    }
  }
  if (hand || offline) return <form className="stack" onSubmit={e => { e.preventDefault(); if (reference.trim() && amount !== null) onByHand(reference.trim()); }}>
    <Note kind="warn" icon={offline ? 'cloud-slash' : 'warning'}>{offline ? 'No internet, so no request can be sent. ' : 'Entered by hand. '}This payment is marked not verified until the owner checks it.</Note>
    {field}
    <label className="f">Transaction ID from the shop’s MoMo message<input autoComplete="off" maxLength={60} value={reference} onChange={e => setReference(e.target.value)} /></label>
    <button className="primary charge" disabled={!reference.trim() || amount === null}>Save as not verified</button>
    {!offline && <button type="button" onClick={() => setHand(false)}>Send a request instead</button>}</form>;
  return <form className="stack" onSubmit={e => void send(e)}>{field}
    <label className="f">Customer’s MoMo number<input className="phone" inputMode="tel" autoComplete="off" value={phone} onChange={e => { setPhone(e.target.value); setPicked(null); }} /></label>
    <div className="nets" role="group" aria-label="Network">{NETWORKS.map(([code, name]) => <button type="button" key={code} aria-pressed={network === code} onClick={() => setPicked(code)}>{name}</button>)}</div>
    {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}
    <button className="primary charge" disabled={!number || !network || amount === null || busy}><Icon name="paper-plane-tilt" />{busy ? 'Sending…' : `Send ${money(amount ?? 0)} request`}</button>
    <button type="button" onClick={() => setHand(true)}>Enter the ID by hand</button></form>;
}

/** The request is out. Nothing is handed over until Paystack says it is paid. */
function Waiting({ request, onChange, onPaid, onOther, onClose }:
  { request: Request; onChange: (r: Request) => void; onPaid: () => void; onOther: (m: Method) => void; onClose: () => void }) {
  const [code, setCode] = useState('');
  const [typing, setTyping] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const { id, status } = request;
  const asked = typing || status === 'code';
  useEffect(() => { if (status === 'paid') onPaid(); }, [status]);
  useEffect(() => {
    const clock = setInterval(() => setSeconds(s => s + 1), 1000);
    return () => clearInterval(clock);
  }, []);
  useEffect(() => {
    if (status !== 'pending') return;
    let gone = false, timer: ReturnType<typeof setTimeout>;
    const ask = async () => {
      let next: Momo | null = null;
      try {
        next = await momoStatus(id);
      } catch (e) {
        if (e instanceof MomoRefused) next = { status: 'failed', message: 'The request did not reach the server.' };
      }
      if (gone) return;
      if (next && next.status !== 'pending') onChange({ ...request, ...next });
      else timer = setTimeout(() => void ask(), 3000);
    };
    timer = setTimeout(() => void ask(), 3000);
    return () => { gone = true; clearTimeout(timer); };
  }, [id, status]);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !/^\d{3,10}$/.test(code)) return;
    setBusy(true);
    try {
      const next = await momoCode(id, code);
      setTyping(false);
      setCode('');
      onChange({ ...request, ...next });
    } catch (e) {
      onChange({ ...request, message: e instanceof MomoRefused ? e.message : 'No answer. Try the code again.' });
    }
    setBusy(false);
  }
  const who = `${NETWORKS.find(n => n[0] === request.network)![1]} · ${request.phone}`;
  if (status === 'failed') return <Dialog title="MoMo payment" onClose={onClose}>
    <Note kind="bad" icon="x-circle">Not paid. {request.message || 'The customer declined, or did not approve in time.'}</Note>
    <button className="primary charge" data-focus onClick={() => onOther('momo')}>Send it again</button>
    <div className="row"><button onClick={() => onOther('cash')}>Take cash instead</button></div></Dialog>;
  return <Dialog title={asked ? 'Enter the code' : 'MoMo payment'} onClose={onClose}><div className="center stack">
    <div className="pulse"><Icon name="device-mobile" /></div><p className="due">{money(request.amount)}</p>
    {asked ? <form className="stack" onSubmit={e => void submit(e)}>
      <p className="muted">{request.message || 'Type the code the customer reads out.'}</p>
      <input className="big" inputMode="numeric" autoComplete="off" autoFocus aria-label="Code from the customer" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
      <button className="primary charge" disabled={busy || code.length < 3}>Confirm payment</button></form>
      : <><h2>Ask the customer to approve on their phone</h2><p className="muted">{who} · waiting {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</p>
        <p className="muted small">Do not hand over the goods yet. A text from the customer’s network is not proof.</p></>}
    <div className="row">{!asked && <button onClick={() => setTyping(true)}><Icon name="keyboard" />They got a code</button>}<button onClick={onClose}>Stop waiting</button></div>
  </div></Dialog>;
}

function Credit({ field, amount, by, people, onTake }:
  { field: React.ReactNode; amount: number | null; by: SoldBy; people: Person[]; onTake: (customerId: string, approvedBy?: string) => void }) {
  const [all, setAll] = useState<Customer[] | null>(null);
  const [find, setFind] = useState('');
  const [chosen, setChosen] = useState<Customer | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [approving, setApproving] = useState(false);
  useEffect(() => { void customers().then(setAll); }, []);
  if (!by.staffId) return <Note kind="warn" icon="users">Selling on credit needs staff sign-in. Add a cashier and a manager in the owner screens.</Note>;
  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const id = await addCustomer(name.trim().slice(0, 40), momoNumber(phone) ?? phone.trim());
    const list = await customers();
    setAll(list);
    setChosen(list.find(c => c.id === id) ?? null);
    setAdding(false);
  }
  if (adding) return <form className="stack" onSubmit={e => void create(e)}>
    <label className="f">Name<input autoComplete="off" maxLength={40} autoFocus value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="f">Phone<input inputMode="tel" autoComplete="off" maxLength={20} value={phone} onChange={e => setPhone(e.target.value)} /></label>
    <p className="muted small">A new customer has no limit until the owner sets one, so a manager approves their first credit.</p>
    <button className="primary charge" disabled={!name.trim()}>Save customer</button><button type="button" onClick={() => setAdding(false)}>Back</button></form>;
  if (!chosen) {
    const q = find.trim().toLowerCase();
    const found = (all ?? []).filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q)).slice(0, 4);
    return <div className="stack"><input autoComplete="off" aria-label="Find a customer" placeholder="Name or phone" value={find} onChange={e => setFind(e.target.value)} />
      {found.map(c => <CustomerRow key={c.id} c={c} onPick={() => setChosen(c)} />)}
      {all && !found.length && <p className="muted">No customer found.</p>}
      <button type="button" className="ic" onClick={() => setAdding(true)}><Icon name="user-plus" />New customer</button></div>;
  }
  const { over_pesewas, needs_manager } = creditCheck(chosen, chosen.limit_pesewas, amount ?? 0);
  const kv = (k: string, v: string) => <div className="kv"><span>{k}</span><b>{v}</b></div>;
  return <div className="stack">{field}
    <div>{kv('Customer', chosen.name)}{kv('Owes now', money(Math.max(0, chosen.owes_pesewas)))}{kv('After this sale', money(Math.max(0, chosen.owes_pesewas + (amount ?? 0))))}{kv('Limit', money(chosen.limit_pesewas))}</div>
    {needs_manager && <Note kind="bad" icon="warning">{chosen.name} {over_pesewas > 0 ? `would go ${money(over_pesewas)} over their limit` : ''}{chosen.days_late ? `${over_pesewas > 0 ? ' and' : ''} is ${dueText(chosen)}` : ''}.</Note>}
    <button className="primary charge" disabled={amount === null} onClick={() => needs_manager ? setApproving(true) : onTake(chosen.id)}>
      {needs_manager ? <><Icon name="lock-key" />Manager approval</> : `Put ${money(amount ?? 0)} on credit`}</button>
    <button type="button" onClick={() => setChosen(null)}>Choose someone else</button>
    {approving && <PinCheck title="Manager approval" people={people.filter(p => p.role === 'manager')} intro={`${money(amount ?? 0)} on credit for ${chosen.name}.`}
      onClose={() => setApproving(false)} onRight={m => { setApproving(false); onTake(chosen.id, m.id); }} />}
  </div>;
}

export function Receipt({ done, branch, offline, onClose }: { done: Done; branch: string; offline: boolean; onClose: () => void }) {
  const { settings, sale, priced } = done;
  const when = new Date(done.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const row = (label: string, value: string, strong = false) => <div className={`sum ${strong ? 'strong' : ''}`} key={label}><span>{label}</span><span>{value}</span></div>;
  const heading = `${settings.name}${branch && `, ${branch}`}`;
  const tin = settings.vat_registered && settings.tin ? `TIN ${settings.tin}` : '';
  const items = done.lines.map(l => [`${l.qty} × ${l.name}`, money(l.qty * l.unit_price_pesewas), l.key] as const);
  const taxes = taxRows(priced, settings, done.at.slice(0, 10)).map(([k, v]) => [k, money(v)] as const);
  const off = sale.discount_pesewas ? [['Discount', `−${money(sale.discount_pesewas)}`] as const] : [];
  const sums = [['Total', money(sale.total_pesewas)],
    ...done.payments.map(p => [`${paidAs(p)}${p.method === 'credit' && done.customer ? `, ${done.customer}` : ''}`, money(p.amount_pesewas)] as const),
    ...(done.payments.some(p => p.method === 'cash') ? [['Change', money(done.change)] as const] : [])] as const;
  /** Opens WhatsApp with the receipt typed out; the cashier picks who gets it and presses send. */
  function share() {
    const text = [heading, tin, `Receipt ${done.receipt}, ${when}`, done.servedBy && `Served by ${done.servedBy}`, '',
      ...items.map(([name, amount]) => `${name}  ${amount}`), '',
      ...[...off, ...taxes, ...sums].map(([k, v]) => `${k}  ${v}`)].filter((line, i, all) => line || (i > 1 && all[i - 1] !== '')).join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  }
  return <Dialog title="Sale complete" onClose={onClose}>
    <div className="center stack"><div className="tick"><Icon name="check" bold /></div>
      <p className="due">{money(sale.total_pesewas)}</p><p className="muted">{done.change ? `Change ${money(done.change)}`
        : done.payments.length > 1 ? 'Paid in full' : done.payments[0]!.method === 'cash' ? 'Paid exactly' : paidAs(done.payments[0]!)}</p></div>
    {offline && <Note kind="warn" icon="cloud-slash">Saved on this till. It will sync when the internet returns.</Note>}
    <div className="receipt"><b>{heading}</b>
      {tin && <span>{tin}</span>}
      <span className="muted">Receipt {done.receipt} · {when}</span>
      {done.servedBy && <span className="muted">Served by {done.servedBy}</span>}<hr />
      {items.map(([name, amount, key]) => <div className="sum" key={key}><span>{name}</span><span>{amount}</span></div>)}<hr />
      {[...off, ...taxes].map(([k, v]) => row(k, v))}
      {row('Total', sums[0][1], true)}
      {sums.slice(1).map(([k, v], i) => <div className="sum" key={i}><span>{k}</span><span>{v}</span></div>)}</div>
    <div className="row"><button onClick={() => window.print()}><Icon name="printer" />Print</button><button onClick={share}><Icon name="whatsapp-logo" />WhatsApp</button></div>
    <button className="primary charge" data-focus onClick={onClose}>New sale</button>
  </Dialog>;
}
