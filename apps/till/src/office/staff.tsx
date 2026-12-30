// Staff, their shifts, and what was done (approved mock-up, pos-brief/mockups/shifts.html).
import type { Role } from '@counter/domain';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { call, NO_NET, Unreachable } from './api.ts';
import { Dialog, Icon, Note, useEnter, useOnline } from '../ui.tsx';
import { money } from './products.tsx';

type Person = { id: string; name: string; role: Role; active: boolean; lastShiftAt: string | null };
type ShiftRow = { id: string; till: string; cashier: string; openedAt: string; closedAt: string | null; closedBy: string | null; note: string | null; counted: number | null; expected: number };
type Event = { at: string; kind: string; who: string | null; by: string | null; till: string | null; amount: number | null; text: string | null };

/** A list from the server, or a sentence saying why not. */
function useList<T>(path: string, businessId: string, onSignOut: () => void) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [problem, setProblem] = useState('');
  const online = useOnline();
  const load = useCallback(async () => {
    try {
      const r = await call(`${path}?businessId=${businessId}`);
      if (r.status === 401) return onSignOut();
      if (!r.ok) return setProblem('That did not work. Try again.');
      setProblem('');
      setRows(r.data);
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      setProblem(NO_NET);
    }
  }, [path, businessId, onSignOut]);
  useEffect(() => { void load(); }, [load, online]);
  return { rows, load, online, note: problem || !online ? <Note kind="warn" icon="cloud-slash">{problem || NO_NET}</Note> : null };
}

const when = (at: string) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const Face = ({ name }: { name: string }) =>
  <span className="face small" style={{ ['--h' as string]: [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7) }} aria-hidden="true">{name[0]}</span>;

const ROLES: Record<Role, { label: string; can: [boolean, string][] }> = {
  cashier: { label: 'Cashier', can: [[true, 'Sell and take payment'], [true, 'Open and close their own shift'], [false, 'Discounts need a manager'], [false, 'Never sees cost or profit']] },
  manager: { label: 'Manager', can: [[true, 'Everything a cashier does'], [true, 'Approve discounts and returns'], [true, 'Unlock a PIN and close another person’s shift'], [false, 'Cannot change prices or staff']] },
  stock_keeper: { label: 'Stock keeper', can: [[true, 'Receive, count and write off stock'], [false, 'Cannot sell'], [false, 'Never sees cost or profit']] },
};

export function Staff({ businessId, onSignOut }: { businessId: string; onSignOut: () => void }) {
  const { rows, load, online, note } = useList<Person>('/owner/staff', businessId, onSignOut);
  const [open, setOpen] = useState<Person | 'new' | null>(null);
  const ref = useEnter<HTMLDivElement>('.person', !!rows);
  return <><div className="head-row"><h1>Staff <span className="muted">{rows?.length}</span></h1>
      <span className="acts"><button className="primary" disabled={!online || !rows} onClick={() => setOpen('new')}><Icon name="user-plus" />Add a person</button></span></div>
    {note}
    {rows && !rows.length && <div className="card narrow done"><Icon name="users" /><h2>No staff yet</h2>
      <p className="muted">Until you add someone, your tills sell without a PIN or shifts. Once you add a cashier or manager, each till asks who is selling.</p></div>}
    <div className="people left" ref={ref}>{rows?.map(p => <button className={`person ${p.active ? '' : 'off'}`} key={p.id} onClick={() => setOpen(p)}>
      <Face name={p.name} /><b>{p.name}</b><span className="chip">{ROLES[p.role].label}</span>
      <span className="muted small">{!p.active ? 'Turned off' : p.lastShiftAt ? `Last shift ${when(p.lastShiftAt)}` : 'No shift yet'}</span></button>)}</div>
    {open && <PersonDialog person={open === 'new' ? null : open} businessId={businessId} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} />}
  </>;
}

function PersonDialog({ person: p, businessId, onClose, onSaved }: { person: Person | null; businessId: string; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(p?.name ?? '');
  const [role, setRole] = useState<Role>(p?.role ?? 'cashier');
  const [pin, setPin] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  async function save(active: boolean) {
    setBusy(true);
    setProblem('');
    try {
      const r = await call(p ? `/owner/staff/${p.id}` : '/owner/staff', { businessId, name, role, pin, active });
      if (r.ok) return onSaved();
      setProblem(r.data?.error ?? 'That did not work. Try again.');
    } catch (e) {
      if (!(e instanceof Unreachable)) throw e;
      setProblem(NO_NET);
    }
    setBusy(false);
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void save(p?.active ?? true); };
  return <Dialog title={p ? p.name : 'Add a person'} onClose={onClose}><form className="stack" onSubmit={submit} noValidate>
    <label className="f">Name<input autoComplete="off" maxLength={40} placeholder="Name shown on the till" data-focus={p ? undefined : true} value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="f">Job<select value={role} onChange={e => setRole(e.target.value as Role)}>{Object.entries(ROLES).map(([v, r]) => <option key={v} value={v}>{r.label}</option>)}</select></label>
    <ul className="can">{ROLES[role].can.map(([yes, text]) => <li key={text} className={yes ? '' : 'no'}><Icon name={yes ? 'check-circle' : 'minus-circle'} /><span>{text}</span></li>)}</ul>
    <label className="f">{p ? 'New PIN (leave empty to keep)' : '4-digit PIN'}<input type="password" inputMode="numeric" maxLength={4} autoComplete="new-password" value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} /></label>
    {problem && <span className="err" role="alert">{problem}</span>}
    <div className="row">{p && <button type="button" disabled={busy || !online} onClick={() => void save(!p.active)}>{p.active ? 'Turn off' : 'Turn on'}</button>}
      <button className="primary" disabled={busy || !online}>Save</button></div>
  </form></Dialog>;
}

export function Shifts({ businessId, onSignOut }: { businessId: string; onSignOut: () => void }) {
  const { rows, note } = useList<ShiftRow>('/owner/shifts', businessId, onSignOut);
  const days = Array.from({ length: 7 }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - 6 + i); return d; });
  const perDay = days.map(d => (rows ?? []).filter(r => r.closedAt && new Date(r.closedAt).toDateString() === d.toDateString())
    .reduce((sum, r) => sum + r.counted! - r.expected, 0));
  const max = Math.max(1, ...perDay.map(Math.abs));
  const say = (diff: number) => (diff ? `${money(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}` : 'balanced');
  const label = (d: Date) => d.toLocaleDateString('en-GB', { weekday: 'short' });
  return <><h1>Shifts</h1>{note}
    {rows && !rows.length && <div className="card narrow done"><Icon name="money" /><h2>No shifts yet</h2><p className="muted">A shift shows here once a till with internet has opened one.</p></div>}
    {!!rows?.length && <><section className="card"><h2>Cash short or over, last 7 days</h2><p className="muted small">Above the middle is over, below is short.</p>
      <div className="weekbars" role="img" aria-label={days.map((d, i) => `${label(d)} ${say(perDay[i]!)}`).join(', ')}>{days.map((d, i) => <div className="wbar" key={i}>
        <i className={perDay[i]! > 0 ? 'over' : perDay[i] ? '' : 'even'} style={{ ['--len' as string]: perDay[i] ? `${Math.max(6, Math.abs(perDay[i]!) / max * 100)}%` : '6px' }} /><span>{label(d)}</span></div>)}</div></section>
      <section className="card">{rows.map(r => { const diff = r.closedAt ? r.counted! - r.expected : null;
        return <div className="shift-row" key={r.id}><Face name={r.cashier} /><span><b>{r.cashier}</b><br /><span className="muted small">{r.till} · {r.closedAt ? when(r.closedAt) : `open since ${when(r.openedAt)}`}
          {r.closedBy && r.closedBy !== r.cashier && ` · closed by ${r.closedBy}`}{r.note && ` · “${r.note}”`}</span></span>
          {diff === null ? <span className="chip">Open</span> : <span className={`chip ${diff < 0 ? 'warn' : ''}`}>{say(diff)}</span>}</div>; })}</section></>}
  </>;
}

function describe(e: Event): [string, string, boolean] {
  const amount = money(e.amount ?? 0);
  switch (e.kind) {
    case 'discount': return ['percent', `${e.by} approved 5% off for ${e.who}, ${amount}`, false];
    case 'sale_cleared': return ['trash', `${e.who} cleared a sale of ${amount}`, true];
    case 'pin_locked': return ['lock-simple', `${e.who}’s PIN was locked after 5 wrong tries`, true];
    case 'pin_unlocked': return ['lock-open', `${e.by} unlocked ${e.who}’s PIN`, false];
    case 'cash_out': return ['money', `${e.who} took out ${amount} (${e.text})`, false];
    case 'repaid': return ['money', `${e.who ?? 'Someone'} took ${amount} from ${e.by} towards their debt, ${e.text === 'momo' ? 'by MoMo' : `by ${e.text}`}`, false];
    case 'return': return ['arrow-u-up-left', `${e.who ?? 'Someone'} took back goods, ${amount} (${e.text}), approved by ${e.by ?? 'nobody'}`, !e.by];
    case 'stock_delivery': return ['truck', `${e.who ?? 'Someone'} received a delivery, ${e.amount} items`, false];
    case 'stock_writeoff': return ['trash', `${e.who ?? 'Someone'} wrote off ${e.amount} (${e.text})`, true];
    case 'stock_count': return ['clipboard-text', `${e.who ?? 'Someone'} sent a count of ${e.text} products`, false];
    case 'cash_in': return ['money', `${e.who} put in ${amount} (${e.text})`, false];
    // prices are written to the log in pesewas
    default: return ['tag', (e.text ?? '').replace(/(\d+) to (\d+) pesewas/, (_, a, b) => `${money(Number(a))} to ${money(Number(b))}`).replace(/^./, c => c.toUpperCase()), false];
  }
}

export function Activity({ businessId, onSignOut }: { businessId: string; onSignOut: () => void }) {
  const { rows, note } = useList<Event>('/owner/activity', businessId, onSignOut);
  return <><h1>Activity</h1><p className="muted">Nothing here can be changed or deleted from the app.</p>{note}
    <section className="card"><div className="feed">{rows?.map((e, i) => { const [icon, text, warn] = describe(e);
      return <div className={`ev ${warn ? 'warn' : ''}`} key={i}><span className="ib"><Icon name={icon} /></span>
        <span><b>{text}</b><br /><span className="small muted">{[e.till, when(e.at)].filter(Boolean).join(' · ')}</span></span></div>; })}
      {rows && !rows.length && <p className="muted">Nothing yet.</p>}</div></section></>;
}
