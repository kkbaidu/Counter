import { useCallback, useEffect, useState } from 'react';
import { call, NO_NET, Unreachable, type Branch, type Business, type Flag, type Till } from './api.ts';
import { Dialog, Icon, Note, useEnter, useOnline } from '../ui.tsx';

const STATUS = { on: ['On', ''], off: ['Turned off', 'off'], new: ['Not set up', 'new'] } as const;
const money = (p: number) => 'GH₵' + (p / 100).toFixed(2);
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
const when = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()
  ? `Today, ${new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : day(iso);
const TAX = { standard: 'standard rate', exempt: 'tax exempt', zero: 'zero rated' } as Record<string, string>;

function explain(f: Flag) {
  if (f.reason.includes('price differs')) return `${f.item} sold at ${money(f.soldPesewas!)}. Your price is ${money(f.pricePesewas!)}.`;
  if (f.reason.includes('tax class differs')) return `${f.item} sold as ${TAX[f.soldClass!]}. It is set to ${TAX[f.itsClass!]}.`;
  if (f.reason.includes('earlier rate')) return 'Taxed at an older tax rate.';
  if (f.reason.includes('VAT settings')) return 'The till’s VAT setting was not the same as your shop’s.';
  return f.reason;
}

type Open = { kind: 'code'; till: Till; code: string; until: number } | { kind: 'off'; till: Till } | { kind: 'flags'; flags: Flag[] } | { kind: 'add' } | null;

export function Tills({ business, name, dark, onTheme, onSignOut }:
  { business: Business; name: string; dark: boolean; onTheme: () => void; onSignOut: () => void }) {
  const [data, setData] = useState<{ tills: Till[]; branches: Branch[] } | null>(null);
  const [dialog, setDialog] = useState<Open>(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const ref = useEnter<HTMLDivElement>('.till', !!data);

  /** Every request here: says what went wrong, and sends a lapsed session back to the start. */
  const ask = useCallback(async (path: string, body?: object) => {
    setBusy(true);
    try {
      const r = await call(path, body);
      if (r.status === 401) { onSignOut(); return null; }
      setProblem(r.ok ? '' : 'That did not work. Try again.');
      return r.ok ? r.data : null;
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      setProblem(NO_NET);
      return null;
    } finally {
      setBusy(false);
    }
  }, [onSignOut]);
  const load = useCallback(async () => {
    const got = await ask(`/owner/tills?businessId=${business.id}`);
    if (got) setData(got);
  }, [ask, business.id]);
  useEffect(() => { void load(); }, [load, online]);

  const close = () => { setDialog(null); void load(); };
  const post = (path: string, more: object = {}) => ask(path, { businessId: business.id, ...more });
  async function newCode(till: Till) {
    const got = await post(`/owner/tills/${till.id}/enrolment-code`);
    if (got) setDialog({ kind: 'code', till, code: got.code, until: Date.now() + 10 * 60_000 });
  }
  async function showFlags() {
    const flags = await ask(`/owner/flags?businessId=${business.id}`);
    if (flags) setDialog({ kind: 'flags', flags });
  }

  const flaggedTills = data?.tills.filter(t => t.flagged) ?? [];
  const flagged = flaggedTills.reduce((n, t) => n + t.flagged, 0);
  const off = busy || !online;

  return <div className="shell">
    <nav className="nav" aria-label="Screens">
      <span className="logo" aria-hidden="true"><Icon name="storefront" bold /></span>
      <a href="/office.html" aria-current="page"><Icon name="devices" />Tills</a>
      <span className="avatar" title={`Signed in: ${name}`}>{name.slice(0, 1).toUpperCase()}</span>
    </nav>
    <div className="stage">
      <header className="top">
        <div className="who"><b>{business.name}</b><span className="muted small hide">{name}</span></div>
        <button className="round" aria-label="Switch light or dark" onClick={onTheme}><Icon name={dark ? 'sun' : 'moon'} /></button>
        <button className="round" aria-label="Sign out" title="Sign out" onClick={onSignOut}><Icon name="sign-out" /></button>
      </header>
      <main><div className="page" ref={ref}>
        <div className="head-row"><h1>Tills</h1>
          <button className="primary" disabled={off || !data} onClick={() => setDialog({ kind: 'add' })}><Icon name="plus" bold />Add a till</button></div>
        {(!online || problem) && <Note kind="warn" icon="cloud-slash">{problem || NO_NET}</Note>}
        {flagged > 0 && <div className="note warn flag"><Icon name="warning" />
          <span><b>{flagged} {flagged === 1 ? 'sale' : 'sales'}{flaggedTills.length === 1 ? ` on ${flaggedTills[0]!.name}` : ''} {flagged === 1 ? 'needs' : 'need'} a look.</b><br />
            Saved, but not matching your price list or settings.</span>
          <button onClick={() => void showFlags()} disabled={off}>See them</button></div>}
        {!data && !problem && <p className="muted">Getting your tills…</p>}
        {data?.tills.length === 0 && <p className="empty">No tills yet. Add one to start selling.</p>}
        <div className="tills">{data?.tills.map(t => {
          const [label, kind] = STATUS[t.status];
          return <article className={`card till ${kind}`} key={t.id}>
            <div className="head"><span className="ib"><Icon name={t.status === 'off' ? 'power' : 'device-tablet'} /></span>
              <div><h2>{t.name || t.code}</h2><span className="muted small">{t.branchName} · {t.code}</span></div></div>
            <span className={`chip ${kind}`}>{label}</span>
            {t.status === 'new' ? <p className="muted">Get a code, then type it on the tablet or PC you will sell from.</p>
              : <dl><dt>Last sale received</dt><dd>{t.lastSaleAt ? when(t.lastSaleAt) : 'None yet'}</dd><dt>Set up</dt><dd>{day(t.enrolledAt!)}</dd></dl>}
            <div className="row">{t.status === 'on'
              ? <><button disabled={off} onClick={() => void newCode(t)}>New code</button><button disabled={off} onClick={() => setDialog({ kind: 'off', till: t })}>Turn off</button></>
              : <button className="primary" disabled={off} onClick={() => void newCode(t)}>{t.status === 'off' ? 'Set up again' : 'Set up'}</button>}</div>
          </article>;
        })}</div>
      </div></main>
    </div>

    {dialog?.kind === 'code' && <CodeDialog {...dialog} onClose={close} />}
    {dialog?.kind === 'off' && <Dialog title={`Turn off ${dialog.till.name}?`} onClose={close}>
      <p>It stops sending sales at once and stops selling when it next reaches the internet.</p>
      <p className="note"><Icon name="receipt" /><span>Sales still on it are not lost. They arrive if you set the same till up again.</span></p>
      <p className="muted small">A lost device keeps what is already on it, and may get shop updates for 5 more minutes.</p>
      {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}
      <div className="row"><button onClick={close}>Keep it on</button>
        <button className="danger" disabled={off} onClick={() => void post(`/owner/tills/${dialog.till.id}/revoke`).then(ok => ok && close())}>Turn off</button></div>
    </Dialog>}
    {dialog?.kind === 'flags' && <Dialog title="Sales to check" onClose={close}>
      <div className="feed">{dialog.flags.map(f => <div className="ev warn" key={f.id}>
        <span className="ib"><Icon name={f.reason.includes('price') ? 'tag' : 'percent'} /></span>
        <span><b>{f.receiptNo}</b><br /><span className="small">{explain(f)}</span></span></div>)}</div>
      <p className="muted small">A till that was offline can have an old price. If it wasn’t offline, ask who made the sale.</p>
      <button className="primary" onClick={close}>Close</button>
    </Dialog>}
    {dialog?.kind === 'add' && <Dialog title="Add a till" onClose={close}>
      <form className="stack" onSubmit={e => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void post('/owner/tills', { branchId: f.get('branch'), name: String(f.get('name')) }).then(ok => ok && close());
      }}>
        <label className="f">Branch<select name="branch">{data!.branches.map(b => <option key={b.id} value={b.id}>{b.name || b.code}</option>)}</select></label>
        <label className="f">Name<input name="name" autoComplete="off" maxLength={40} placeholder={`Till ${data!.tills.length + 1}`} /></label>
        {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}
        <button className="primary" disabled={off}>Add till</button>
      </form>
    </Dialog>}
  </div>;
}

function CodeDialog({ till, code, until, onClose }: { till: Till; code: string; until: number; onClose: () => void }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const left = Math.max(0, Math.round((until - now) / 1000));
  return <Dialog title={`Code for ${till.name || till.code}`} onClose={onClose}>
    <p className="bigcode">{code}</p>
    <p className="muted">{left ? <>Works once. Runs out in <b>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</b>.</> : 'This code has run out. Close this and get a new one.'}</p>
    <ol className="steps"><li>Open Counter on the till.</li><li>Type this code where it asks.</li><li>Keep it online until it says <b>Synced</b>.</li></ol>
    {till.status === 'on' && <Note kind="warn" icon="info">Using this code signs out the device now set up as {till.name}.</Note>}
    <button className="primary" onClick={onClose}>Done</button>
  </Dialog>;
}
