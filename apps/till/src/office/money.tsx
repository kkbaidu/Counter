// Today, credit, reports and MoMo (approved mock-up, pos-brief/mockups/money.html).
import { toPesewas } from '@counter/domain';
import { useState, type FormEvent } from 'react';
import { uuidv7 } from 'uuidv7';
import { CustomerRow, dueText, Meter } from '../sell/customer.tsx';
import { Photo } from '../sell/photo.tsx';
import { Face } from '../sell/staff.tsx';
import { Dialog, Icon, useEnter } from '../ui.tsx';
import { money } from './products.tsx';
import { useServer } from './stock.tsx';

type Props = { businessId: string; onSignOut: () => void };
type Methods = { total: number; cash: number; momo: number; card: number; credit: number };
type Report = {
  from: string; to: string; total: number; methods: Methods; returned: number; series: { at: string; total: number }[];
  best: { name: string; photo: string | null; total: number; pieces: number }[];
  slow: { name: string; photo: string | null; have: number; lastSold: string | null }[];
  cashiers: { name: string; sales: number; returns: number; short: number }[];
  tax: { base: number; vat: number; nhil: number; getfund: number };
};
type Check = { id: string; kind: 'sale' | 'repayment' | 'orphan'; amount: number; reference: string | null; receiptNo: string | null; who: string | null; at: string };
type Today = Report & {
  lastWeek: number; drawers: { till: string; who: string | null; expected: number | null }[]; profit: { profit: number; known: number; unknown: number };
  momo: Check[]; counts: number; low: string[]; lastReturn: { amount: number; who: string | null; approvedBy: string | null; at: string } | null;
};
type Customer = { id: string; name: string; phone: string; limit: number; days: number; owes_pesewas: number; due_on: string | null; days_late: number };
type Entry = { at: string; kind: 'bought' | 'returned' | 'payment' | 'opening'; amount: number; note: string | null; who: string | null };

const when = (at: string) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const time = (at: string) => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const row = (c: Customer) => ({ ...c, limit_pesewas: c.limit });
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const Kv = ({ k, v }: { k: string; v: string }) => <div className="kv"><span>{k}</span><b>{v}</b></div>;
const Ev = ({ icon, title, sub, end, warn, href }: { icon: string; title: string; sub: string; end?: React.ReactNode; warn?: boolean; href?: string }) => {
  const body = <><span className="ib"><Icon name={icon} /></span><span><b>{title}</b><br /><span className="small muted">{sub}</span></span>{end && <span className="ev-end">{end}</span>}</>;
  return href ? <a className={`ev ${warn ? 'warn' : ''}`} href={href}>{body}</a> : <div className={`ev ${warn ? 'warn' : ''}`}>{body}</div>;
};

/** One series of bars. Pressing a bar reads it out. */
function Bars({ data, label, start }: { data: Report['series']; label: (at: string, full: boolean) => string; start: number }) {
  const [picked, setPicked] = useState<number | null>(null);
  const i = Math.min(picked ?? start, data.length - 1), max = Math.max(1, ...data.map(d => d.total));
  // too many to name each one
  const every = Math.ceil(data.length / 8);
  return <><div className="bars">{data.map((d, n) => <button key={d.at} aria-pressed={n === i} aria-label={`${label(d.at, true)}: ${money(d.total)}`} onClick={() => setPicked(n)}>
    <i style={{ height: `${d.total / max * 100}%` }} /><span>{n % every ? '' : label(d.at, false)}</span></button>)}</div>
    {data[i] && <p className="readout">{label(data[i].at, true)} · {money(data[i].total)}</p>}</>;
}
const hourLabel = (at: string) => { const h = Number(at.slice(11)); return `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`; };
const dayLabel = (at: string, full: boolean) => new Date(at.slice(0, 10)).toLocaleDateString('en-GB', full ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' });

function Split({ parts, colours }: { parts: [string, number][]; colours: string[] }) {
  const sum = parts.reduce((n, p) => n + p[1], 0);
  return <><div className="split" role="img" aria-label={parts.map(([n, v]) => `${n} ${money(v)}`).join(', ')}>{parts.map(([n, v], i) => v > 0 && <i key={n} style={{ flex: v, background: colours[i] }} />)}</div>
    {parts.map(([n, v], i) => <div className="keyrow" key={n}><i style={{ background: colours[i] }} /><span>{n} <span className="muted small">{sum ? Math.round(v / sum * 100) : 0}%</span></span><b>{money(v)}</b></div>)}</>;
}
const paid = (m: Methods): [string, number][] => [['Cash', m.cash], ['MoMo', m.momo], ['Card', m.card], ['Credit', m.credit]];
const COLOURS = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)'];

export function Today(props: Props) {
  const { data, note } = useServer<Today>('/owner/today', props);
  if (!data) return <><h1>Today</h1>{note}</>;
  // from the first hour anything sold to now, so the empty night is not drawn
  const hour = new Date().getUTCHours();
  const first = data.series.findIndex(s => s.total > 0);
  const hours = data.series.slice(Math.max(0, Math.min(first < 0 ? hour : first, hour - 7)), hour + 1);
  const more = data.total - data.lastWeek;
  const weekday = new Date().toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' });
  const byHand = data.momo.filter(m => m.kind !== 'orphan'), orphans = data.momo.filter(m => m.kind === 'orphan');
  return <><h1>Today</h1>{note}
    <div className="cols"><div className="col">
      <section className="card hero money-hero"><span>Sales so far</span><b className="due">{money(data.total)}</b>
        {data.lastWeek > 0 && <span className="chip"><Icon name={more < 0 ? 'trend-down' : 'trend-up'} bold />{money(Math.abs(more))} {more < 0 ? 'less' : 'more'} than last {weekday} by now</span>}
        <Bars data={hours} label={hourLabel} start={hours.length - 1} /></section>
      <section className="card"><h2>How people paid</h2><Split parts={paid(data.methods)} colours={COLOURS} /></section></div>
    <div className="col">
      <section className="card"><h2>Needs you</h2><div className="feed">
        {byHand.length > 0 && <Ev href="#momo" warn icon="device-mobile" title={`${count(byHand.length, 'MoMo payment')} not verified`} sub={`${money(byHand.reduce((n, m) => n + m.amount, 0))} entered by hand`} />}
        {orphans.length > 0 && <Ev href="#momo" warn icon="warning" title={`MoMo arrived with no sale`} sub={money(orphans.reduce((n, m) => n + m.amount, 0))} />}
        {data.counts > 0 && <Ev href="#stock" icon="clipboard-text" title="A count is waiting" sub="Check it before it changes stock" />}
        {data.low.length > 0 && <Ev href="#stock" icon="package" title={`${count(data.low.length, 'product')} running low`} sub={data.low.slice(0, 3).join(', ')} />}
        {data.lastReturn && <Ev href="#activity" icon="arrow-u-up-left" title={`Return of ${money(data.lastReturn.amount)}`}
          sub={[data.lastReturn.who, data.lastReturn.approvedBy && `approved by ${data.lastReturn.approvedBy}`, time(data.lastReturn.at)].filter(Boolean).join(', ')} />}
        {!data.momo.length && !data.counts && !data.low.length && !data.lastReturn && <p className="muted">Nothing needs you right now.</p>}</div></section>
      <section className="card"><h2>Cash in drawers</h2>{data.drawers.map(d => <Kv key={d.till} k={`${d.till} · ${d.who ?? 'closed'}`} v={money(d.expected ?? 0)} />)}
        <p className="muted small">What should be there. You know the real figure at cash-up.</p></section>
      <section className="card money-hero"><h2>Profit today</h2><b className="due">{data.profit.known ? money(data.profit.profit) : 'Not known yet'}</b>
        <p className="muted small">{data.profit.known ? `Worked out on ${money(data.profit.known)} of sales, before tax, where you have entered the cost. ` : ''}
          {data.profit.unknown > 0 ? `${money(data.profit.unknown)} of sales has no cost yet. Add costs when you receive deliveries.` : ''}</p></section></div></div></>;
}

export function CreditPage(props: Props) {
  const { data, note, send, load } = useServer<{ customers: Customer[] }>('/owner/credit', props);
  const [adding, setAdding] = useState(false);
  const all = data?.customers ?? [];
  const owed = (late: boolean) => all.filter(c => !!c.days_late === late).reduce((n, c) => n + Math.max(0, c.owes_pesewas), 0);
  return <><div className="head-row"><h1>Credit</h1><span className="acts"><button className="primary" onClick={() => setAdding(true)}><Icon name="user-plus" />Add customer</button></span></div>{note}
    {data && <div className="cols"><div className="col"><div className="stack">{all.map(c => <CustomerRow key={c.id} c={row(c)} onPick={() => { location.hash = `#credit/${c.id}`; }} />)}
      {!all.length && <p className="muted">Nobody is in the book yet. Add the people who owe you, with what they owe today.</p>}</div></div>
      <div className="col"><section className="card"><span className="muted">Customers owe you</span><p className="due">{money(owed(false) + owed(true))}</p>
        <Split parts={[['Not late', owed(false)], ['Late', owed(true)]]} colours={['var(--accent-2)', 'var(--bad)']} /></section></div></div>}
    {adding && <Terms title="Add customer" onClose={() => setAdding(false)} onSave={async body => {
      if (await send('/owner/credit', { id: uuidv7(), ...body })) { setAdding(false); void load(); }
    }} />}</>;
}

/** A customer's limit and time to pay; with a name and an opening balance when they are new. */
function Terms({ title, customer, onClose, onSave }: { title: string; customer?: Customer; onClose: () => void; onSave: (body: object) => Promise<void> }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [limit, setLimit] = useState(customer ? (customer.limit / 100).toFixed(2) : '');
  const [days, setDays] = useState(String(customer?.days ?? 30));
  const [opening, setOpening] = useState('');
  const l = toPesewas(limit || '0'), o = toPesewas(opening || '0'), d = Number(days);
  const ready = l !== null && o !== null && Number.isInteger(d) && d >= 1 && d <= 365 && (!!customer || !!name.trim());
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (ready) await onSave(customer ? { limit: l, days: d } : { name: name.trim(), phone, limit: l, days: d, opening: o });
  }
  return <Dialog title={title} onClose={onClose}><form className="stack" onSubmit={e => void submit(e)}>
    {!customer && <><label className="f">Name<input autoComplete="off" maxLength={40} data-focus value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="f">Phone<input inputMode="tel" autoComplete="off" maxLength={20} value={phone} onChange={e => setPhone(e.target.value)} /></label></>}
    <label className="f">Limit (GH₵)<input inputMode="decimal" autoComplete="off" value={limit} onChange={e => setLimit(e.target.value)} /></label>
    <label className="f">Days to pay<input inputMode="numeric" autoComplete="off" value={days} onChange={e => setDays(e.target.value.replace(/\D/g, ''))} /></label>
    {!customer && <label className="f">Already owes you (GH₵)<input inputMode="decimal" autoComplete="off" placeholder="From your notebook" value={opening} onChange={e => setOpening(e.target.value)} /></label>}
    <button className="primary charge" disabled={!ready}>Save</button></form></Dialog>;
}

const ENTRY = { bought: ['basket', 'Bought on credit', '+'], opening: ['notebook', 'Owed before Counter', '+'], payment: ['money', 'Paid', '−'], returned: ['arrow-u-up-left', 'Goods given back', '−'] } as const;
const HOW: Record<string, string> = { cash: 'in cash', momo: 'by MoMo', card: 'by card' };

export function CustomerPage({ id, ...props }: Props & { id: string }) {
  const { data, note, send, load } = useServer<{ customer: Customer; history: Entry[] }>(`/owner/credit/${id}`, props);
  const [dialog, setDialog] = useState<'limit' | 'remind' | null>(null);
  const back = <div><a className="chip" href="#credit"><Icon name="arrow-left" /> All customers</a></div>;
  if (!data) return <>{back}{note}</>;
  const c = data.customer, owes = Math.max(0, c.owes_pesewas);
  const message = `Hello ${c.name}. Your balance with us is ${money(owes)}. Please pay when you can. Thank you.`;
  /** Opens WhatsApp with the message typed out; the owner presses send. */
  const remind = () => {
    const to = /^0\d{9}$/.test(c.phone) ? `233${c.phone.slice(1)}` : '';
    window.open(`https://wa.me/${to}?text=${encodeURIComponent(message)}`, '_blank', 'noopener');
    setDialog(null);
  };
  return <>{back}<div className="head-row who-row"><Face person={c} small /><h1>{c.name}</h1>
    <span className="acts"><button onClick={() => setDialog('limit')}><Icon name="sliders" />Limit</button>
      <button className="primary" disabled={!owes} onClick={() => setDialog('remind')}><Icon name="whatsapp-logo" />Remind</button></span></div>{note}
    <div className="cols"><section className="card"><h2>History</h2><div className="feed">{data.history.map((e, i) => { const [icon, title, sign] = ENTRY[e.kind]; return <Ev key={i} icon={icon}
      title={e.kind === 'payment' ? `Paid ${HOW[e.note ?? ''] ?? ''}` : title} sub={[when(e.at), e.kind === 'payment' || e.kind === 'opening' ? '' : e.note, e.who].filter(Boolean).join(' · ')}
      end={<b>{sign}{money(e.amount)}</b>} />; })}{!data.history.length && <p className="muted">Nothing yet.</p>}</div></section>
    <section className="card money-hero"><span className="muted">Owes</span><b className="due">{money(owes)}</b><Meter c={row(c)} />
      <Kv k="Limit" v={money(c.limit)} /><Kv k="Time to pay" v={`${c.days} days`} /><Kv k="Due" v={dueText(c)} /><Kv k="Phone" v={c.phone || 'None'} /></section></div>
    {dialog === 'limit' && <Terms title="Credit limit" customer={c} onClose={() => setDialog(null)} onSave={async body => {
      if (await send(`/owner/credit/${id}`, body)) { setDialog(null); void load(); }
    }} />}
    {dialog === 'remind' && <Dialog title="Send a reminder" onClose={() => setDialog(null)}><p className="receipt">{message}</p>
      <button className="primary charge" data-focus onClick={remind}><Icon name="whatsapp-logo" />Open WhatsApp</button>
      <p className="muted small">WhatsApp opens with the message ready. You press send.</p></Dialog>}</>;
}

const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
const PERIODS = [['day', 'Today'], ['week', '7 days'], ['month', 'This month'], ['dates', 'Pick dates']] as const;

export function Reports(props: Props) {
  const [period, setPeriod] = useState<(typeof PERIODS)[number][0]>('week');
  const [dates, setDates] = useState({ from: iso(29), to: iso(0) });
  const { from, to } = period === 'day' ? { from: iso(0), to: iso(0) } : period === 'week' ? { from: iso(6), to: iso(0) }
    : period === 'month' ? { from: `${iso(0).slice(0, 8)}01`, to: iso(0) } : dates;
  const { data, note } = useServer<Report>(`/owner/reports?from=${from}&to=${to}`, props);
  const list = useEnter<HTMLDivElement>('.p', data?.from);
  const hourly = from === to;
  return <><div className="head-row"><h1>Reports</h1><span className="acts">
    <a className="button" href={`/owner/reports.csv?from=${from}&to=${to}&businessId=${props.businessId}`} download><Icon name="download-simple" />Download CSV</a></span></div>
    <div className="period" role="group" aria-label="Which days">{PERIODS.map(([k, t]) => <button key={k} aria-pressed={period === k} onClick={() => setPeriod(k)}>{t}</button>)}</div>
    {period === 'dates' && <div className="two"><label className="f">From<input type="date" value={dates.from} max={dates.to} onChange={e => setDates({ ...dates, from: e.target.value })} /></label>
      <label className="f">To<input type="date" value={dates.to} max={iso(0)} onChange={e => setDates({ ...dates, to: e.target.value })} /></label></div>}
    {note}
    {data && <><section className="card money-hero"><span className="muted">Sales</span><b className="due">{money(data.total)}</b>
      {data.returned > 0 && <span className="muted small">{money(data.returned)} given back in returns</span>}
      <Bars key={`${data.from} ${data.to}`} data={data.series} label={hourly ? hourLabel : dayLabel} start={hourly ? new Date().getUTCHours() : data.series.length - 1} /></section>
      <div className="cols" ref={list}><div className="col">
        <section className="card"><h2>Best sellers</h2><div className="plist">{data.best.map(p => <div className="p" key={p.name}><Photo className="ph-box" src={p.photo} /><b>{p.name}</b><span className="r">{money(p.total)}</span>
          <span className="bar"><span style={{ width: `${p.total / data.best[0]!.total * 100}%` }} /></span></div>)}{!data.best.length && <p className="muted">Nothing sold in these days.</p>}</div></section>
        <section className="card"><h2>Slow sellers</h2><div className="feed">{data.slow.map(p => <Ev key={p.name} icon="hourglass" title={p.name}
          sub={`${p.lastSold ? `Last sold ${Math.floor((Date.now() - Date.parse(p.lastSold)) / 86_400_000)} days ago` : 'Never sold'} · ${p.have} on the shelf`} />)}
          {!data.slow.length && <p className="muted">Everything counted has sold in the last week.</p>}</div></section></div>
      <div className="col">
        <section className="card"><h2>How people paid</h2><Split parts={paid(data.methods)} colours={COLOURS} /></section>
        <section className="card"><h2>By cashier</h2><table className="tbl"><thead><tr><th>Name</th><th>Sales</th><th>Returns</th><th>Cash short</th></tr></thead>
          <tbody>{data.cashiers.map(p => <tr key={p.name}><td>{p.name}</td><td>{money(p.sales)}</td><td>{p.returns}</td><td>{money(p.short)}</td></tr>)}</tbody></table>
          {!data.cashiers.length && <p className="muted">No staff added yet.</p>}</section>
        <section className="card"><h2>Tax in these sales</h2><Kv k="Before tax" v={money(data.tax.base)} /><Kv k="VAT" v={money(data.tax.vat)} /><Kv k="NHIL" v={money(data.tax.nhil)} /><Kv k="GETFund" v={money(data.tax.getfund)} />
          <p className="muted small">For your records. This is not a GRA return. Check it with your accountant.</p></section></div></div></>}</>;
}

export function MomoPage(props: Props) {
  const { data, note, send, load } = useServer<{ check: Check[]; confirmed: { id: string; amount: number; receiptNo: string; network: string; at: string }[] }>('/owner/momo', props);
  const [busy, setBusy] = useState(false);
  async function decide(id: string, decision: string) {
    setBusy(true);
    await send(`/owner/momo/${id}`, { decision });
    await load();
    setBusy(false);
  }
  const NETWORK: Record<string, string> = { mtn: 'MTN', vod: 'Telecel', atl: 'AT' };
  return <><div className="head-row"><h1>MoMo payments</h1><span className="acts"><a className="button" href="#momo/paystack"><Icon name="plugs-connected" />Paystack</a></span></div>{note}
    {data && <><section className="card"><h2>Check these</h2><p className="muted small">Open your MoMo statement and find each one.</p><div className="feed">
      {data.check.map(m => <Ev key={m.id} warn icon={m.kind === 'orphan' ? 'warning' : 'question'}
        title={`${money(m.amount)} ${m.kind === 'orphan' ? 'arrived with no sale' : m.kind === 'repayment' ? 'repaid on a debt' : 'entered by hand'}`}
        sub={[m.kind === 'orphan' ? `from ${m.reference}` : `ID ${m.reference}`, m.receiptNo, m.who, when(m.at)].filter(Boolean).join(' · ')}
        end={m.kind === 'orphan' ? <button disabled={busy} onClick={() => void decide(m.id, 'refunded')}>Refunded it</button>
          : <><button disabled={busy} onClick={() => void decide(m.id, 'found')}>I found it</button><button disabled={busy} onClick={() => void decide(m.id, 'missing')}>Not there</button></>} />)}
      {!data.check.length && <p className="muted">Nothing to check.</p>}</div></section>
      <section className="card"><h2>Confirmed today</h2><div className="feed">{data.confirmed.map(m => <Ev key={m.id} icon="check-circle" title={money(m.amount)} sub={`${NETWORK[m.network] ?? m.network} · ${m.receiptNo} · ${time(m.at)}`} />)}
        {!data.confirmed.length && <p className="muted">None yet today.</p>}</div></section></>}</>;
}

export function ConnectPaystack(props: Props) {
  const { data, note, send, load } = useServer<{ last4: string | null; webhook: string }>('/owner/paystack', props);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    if (await send('/owner/paystack', { secret })) { setSecret(''); await load(); }
    setBusy(false);
  }
  return <><div><a className="chip" href="#momo"><Icon name="arrow-left" /> MoMo payments</a></div>
    <div className="narrow stack"><h1>Connect Paystack</h1><p className="muted">Money goes straight to your own Paystack account. Counter never holds it.</p>{note}
      {data?.last4 && <p className="note ok" role="status"><Icon name="check-circle" /><span>Connected. The key ends in <b>{data.last4}</b>.</span></p>}
      <ol className="steps card"><li>Sign in to Paystack and copy your test secret key.</li><li>Paste it below. It is kept on the server and never shown again.</li>
        <li>Once your server is on the internet, put its address followed by this into Paystack’s webhook setting.</li></ol>
      {data && <p className="key">{data.webhook}</p>}
      <form className="stack" onSubmit={e => void save(e)}><label className="f">Secret key<input type="password" autoComplete="off" placeholder="Starts with sk_test_" value={secret} onChange={e => setSecret(e.target.value)} /></label>
        <button className="primary charge" disabled={!secret || busy}>Save and test</button></form>
      <p className="muted small">Paystack charges a fee on each MoMo payment. Check the current rate on their Ghana pricing page.</p></div></>;
}

export const More = ({ links }: { links: readonly (readonly [string, string, string])[] }) =>
  <><h1>More</h1><div className="more-list">{links.map(([to, icon, label]) => <a key={to} className="button" href={to}><Icon name={icon} />{label}</a>)}</div></>;
