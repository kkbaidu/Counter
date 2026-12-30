// Who is selling, and their cash drawer (approved mock-up, pos-brief/mockups/shifts.html).
import { checkPin, expectedCash, pinTry, toPesewas, type Tries } from '@counter/domain';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { closeShift, drawer, logEvent, moveCash, openShift, type Shift } from '../db.ts';
import { Dialog, Icon, Note, useEnter } from '../ui.tsx';
import { money } from './pay.tsx';
import { Update } from './update.tsx';
import type { Person, State } from './use-till.ts';

export const Face = ({ person, small }: { person: { name: string }; small?: boolean }) =>
  <span className={`face ${small ? 'small' : ''}`} style={{ ['--h' as string]: [...person.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7) }} aria-hidden="true">{person.name[0]}</span>;
const ICONS = { synced: 'cloud-check', waiting: 'cloud-arrow-up', offline: 'cloud-slash', problem: 'warning' };
const ROLE = { cashier: 'Cashier', manager: 'Manager', stock_keeper: 'Stock keeper' };

// wrong tries are remembered on this till, so reloading does not give five more
const slot = new URLSearchParams(location.search).get('till') ?? 'till';
const key = (id: string) => `tries-${slot}-${id}`;
const triesFor = (id: string): Tries => JSON.parse(localStorage.getItem(key(id)) ?? '{"wrong":0,"until":0}');

function PinPad({ person, managers, onRight }: { person: Person; managers: Person[]; onRight: () => void }) {
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [tries, setTries] = useState(() => triesFor(person.id));
  const [unlocking, setUnlocking] = useState(false);
  const [, tick] = useState(0);
  const locked = Date.now() < tries.until;
  useEffect(() => {
    if (!locked) return;
    const t = setTimeout(() => tick(n => n + 1), tries.until - Date.now() + 50);
    return () => clearTimeout(t);
  }, [tries, locked]);
  const save = (next: Tries) => { localStorage.setItem(key(person.id), JSON.stringify(next)); setTries(next); };

  async function press(k: string) {
    if (busy || locked) return;
    if (k === 'del') return setPin(p => p.slice(0, -1));
    const next = (pin + k).slice(0, 4);
    setPin(next);
    if (next.length < 4) return;
    setBusy(true);
    const result = pinTry(tries, await checkPin(next, person.pin_hash), Date.now());
    save(result.state);
    setPin('');
    setBusy(false);
    if (result.ok) return onRight();
    if (result.locked) await logEvent('pin_locked', person.id, null, 0);
    setMessage(result.locked ? '' : `Wrong PIN. ${5 - result.state.wrong} tries left.`);
  }
  const handler = useRef(press);
  handler.current = press;
  useEffect(() => {
    if (unlocking) return;
    const keys = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      if (/^\d$/.test(e.key)) void handler.current(e.key);
      if (e.key === 'Backspace') void handler.current('del');
    };
    addEventListener('keydown', keys);
    return () => removeEventListener('keydown', keys);
  }, [unlocking]);

  const others = managers.filter(m => m.id !== person.id);
  if (unlocking) return <PinCheck title="Manager unlock" people={others} intro={`Unlock ${person.name}.`} onClose={() => setUnlocking(false)}
    onRight={manager => { save({ wrong: 0, until: 0 }); setMessage(''); setUnlocking(false); void logEvent('pin_unlocked', person.id, manager.id, 0); }} />;
  return <div className={`pin ${message ? 'wrong' : ''}`}>
    <Face person={person} /><h2>{person.name}, enter your PIN</h2>
    <div className="dots" aria-label={`${pin.length} digits entered`}>{[0, 1, 2, 3].map(i => <i key={i} className={i < pin.length ? 'on' : ''} />)}</div>
    <p className="err" role="alert">{locked ? 'Too many wrong PINs. Wait 5 minutes, or ask a manager to unlock.' : message}</p>
    <div className="pinpad">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].map(k => k
      ? <button type="button" key={k} disabled={locked || busy} aria-label={k === 'del' ? 'Delete' : undefined} onClick={() => void press(k)}>{k === 'del' ? <Icon name="backspace" bold /> : k}</button>
      : <span key="gap" />)}</div>
    {locked && others.length > 0 && <button type="button" onClick={() => setUnlocking(true)}><Icon name="lock-open" />Manager unlock</button>}
  </div>;
}

/** Asks one of `people` for their PIN, choosing which first if there is more than one. */
export function PinCheck({ title, intro, people, onRight, onClose }:
  { title: string; intro: string; people: Person[]; onRight: (person: Person) => void; onClose: () => void }) {
  const [chosen, setChosen] = useState(people.length === 1 ? people[0]! : null);
  return <Dialog title={title} onClose={onClose}><div className="center stack"><p className="muted">{intro}</p>
    {!people.length ? <p>No manager has been added yet.</p>
      : chosen ? <PinPad person={chosen} managers={[]} onRight={() => onRight(chosen)} />
      : <div className="people">{people.map(p => <button className="person" key={p.id} onClick={() => setChosen(p)}><Face person={p} /><b>{p.name}</b></button>)}</div>}
  </div></Dialog>;
}

/** Everything between a locked till and a till that can sell. */
export function Gate({ state, selling, me, branch, onSignIn, onBack, onCloseOther }: {
  state: State; selling: boolean; me: Person | null; branch: string; onSignIn: (p: Person) => void; onBack: () => void; onCloseOther: () => void;
}) {
  const [chosen, setChosen] = useState<Person | null>(null);
  const ref = useEnter<HTMLDivElement>('.people .person', !chosen && !me);
  const page = (body: ReactNode) => <main className="gate" ref={ref}>
    <div id="sync" className="sync" data-state={state.sync.state} role="status"><Icon name={ICONS[state.sync.state]} /><span>{state.sync.text}</span></div>
    <Update selling={selling} />
    {state.refused.length > 0 && <Note kind="bad" icon="warning">Something was refused by the server. A manager must look.</Note>}{body}</main>;
  const back = () => { setChosen(null); onBack(); };

  if (me && state.shift) {
    const owner = state.people.find(p => p.id === state.shift!.staff_id)?.name ?? 'Someone';
    return page(<div className="card"><Face person={me} /><h1>{owner}’s shift is open on this till.</h1>
      <p className="muted">One drawer has one cashier. {me.role === 'manager' ? 'You can count it and close it.' : `${owner} can sign in, or a manager can close it.`}</p>
      {me.role === 'manager' && <button className="primary charge" onClick={onCloseOther}>Close {owner}’s shift</button>}
      <button onClick={back}>Back</button></div>);
  }
  if (me) return page(<OpenShift me={me} onBack={back} />);
  if (chosen) return page(<><div className="card"><PinPad key={chosen.id} person={chosen} managers={state.people.filter(p => p.role === 'manager')}
    onRight={() => { setChosen(null); onSignIn(chosen); }} /></div><button onClick={() => setChosen(null)}><Icon name="arrow-left" />Not {chosen.name}?</button></>);
  return page(<><div><h1>Who’s selling?</h1><p className="muted">{[state.shop?.name, branch, state.till?.code].filter(Boolean).join(' · ')}</p></div>
    <div className="people">{state.people.map(p => <button className="person" key={p.id} onClick={() => setChosen(p)}>
      <Face person={p} /><b>{p.name}</b><span className="muted small">{ROLE[p.role]}</span></button>)}</div></>);
}

function OpenShift({ me, onBack }: { me: Person; onBack: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const float = toPesewas(typed);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (float === null || busy) return;
    setBusy(true);
    await openShift(me.id, float);
  }
  return <><form className="card" onSubmit={e => void submit(e)}><Face person={me} /><h1>Open your shift</h1>
    <p className="muted">Count the money in the drawer before the first sale.</p>
    <label className="f"><span className="sr">Money in the drawer (GH₵)</span><input className="big" inputMode="decimal" autoComplete="off" autoFocus placeholder="0.00" value={typed} onChange={e => setTyped(e.target.value)} /></label>
    <div className="chips">{[0, 10000, 20000, 50000].map(v => <button type="button" key={v} onClick={() => setTyped((v / 100).toFixed(2))}>{money(v).replace('.00', '')}</button>)}</div>
    <button className="primary charge" disabled={float === null || busy}><Icon name="lock-simple-open" />Open shift</button></form>
    <button onClick={onBack}>Back</button></>;
}

export function CashDialog({ shift, me, onClose }: { shift: Shift; me: Person; onClose: () => void }) {
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const pesewas = toPesewas(amount);
    if (!pesewas || !reason.trim()) return setProblem('Enter the amount and what it is for.');
    await moveCash(shift.id, me.id, direction, pesewas, reason.trim().slice(0, 80));
    onClose();
  }
  return <Dialog title="Cash in or out" onClose={onClose}><form className="stack" onSubmit={e => void submit(e)} noValidate>
    <div className="chips" role="group" aria-label="Which way">{(['out', 'in'] as const).map(d =>
      <button type="button" key={d} aria-pressed={d === direction} onClick={() => setDirection(d)}>{d === 'out' ? 'Taking money out' : 'Putting money in'}</button>)}</div>
    <label className="f"><span className="sr">Amount (GH₵)</span><input className="big" inputMode="decimal" autoComplete="off" data-focus placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} /></label>
    <label className="f">What for?<input autoComplete="off" maxLength={80} value={reason} onChange={e => setReason(e.target.value)} /></label>
    <div className="chips">{(direction === 'out' ? ['Delivery', 'Supplier', 'Owner took cash'] : ['More change', 'Owner added cash']).map(r => <button type="button" key={r} onClick={() => setReason(r)}>{r}</button>)}</div>
    {problem && <span className="err" role="alert">{problem}</span>}
    <button className="primary charge">Record</button></form></Dialog>;
}

const NOTES = [20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50, 20, 10];
const noteName = (v: number) => (v >= 100 ? `GH₵${v / 100}` : `${v}p`);

export function CloseShift({ shift, me, offline, onClosed }: { shift: Shift; me: Person; offline: boolean; onClosed: () => void }) {
  const [counts, setCounts] = useState<Record<number, string>>({});
  // worked out only once the count is in, so it cannot steer the count
  const [seen, setSeen] = useState<Awaited<ReturnType<typeof drawer>> | null>(null);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const n = (v: number) => Math.min(100_000, parseInt(counts[v] || '0', 10) || 0);
  const counted = NOTES.reduce((s, v) => s + n(v) * v, 0);
  const set = (v: number, text: string) => setCounts(c => ({ ...c, [v]: text.replace(/\D/g, '').slice(0, 6) }));

  if (!seen) return <div className="closing"><div><h1>Close your shift</h1><p className="muted">Count the drawer first. The expected amount shows after you submit, so the count stays honest.</p></div>
    <section className="card"><h2>Notes and coins</h2><div className="denoms">{NOTES.map(v => <div className="denom" key={v}><div className="face-note"><b>{noteName(v)}</b></div>
      <div className="stepper"><button aria-label={`One fewer ${noteName(v)}`} onClick={() => set(v, String(Math.max(0, n(v) - 1)))}><Icon name="minus" bold /></button>
        <input inputMode="numeric" autoComplete="off" aria-label={`Number of ${noteName(v)}`} value={counts[v] ?? ''} placeholder="0" onChange={e => set(v, e.target.value)} />
        <button aria-label={`One more ${noteName(v)}`} onClick={() => set(v, String(n(v) + 1))}><Icon name="plus" bold /></button></div>
      <small>{money(n(v) * v)}</small></div>)}</div></section>
    <div className="card counted"><span className="muted">Counted</span><p className="due">{money(counted)}</p>
      <button className="primary charge" onClick={() => void drawer(shift).then(setSeen)}>Submit count</button></div></div>;

  const expected = expectedCash(seen.float, seen.sales, seen.moves), diff = counted - expected;
  async function close(e: FormEvent) {
    e.preventDefault();
    if (diff && !note.trim()) return setProblem('Say what you think happened.');
    setBusy(true);
    await closeShift(shift.id, me.id, counted, expected, note.trim().slice(0, 200));
    onClosed();
  }
  const kv = (label: string, value: string, key?: number) => <div className="kv" key={key ?? label}><span>{label}</span><b>{value}</b></div>;
  return <div className="closing"><h1>Shift count</h1>
    {offline && <Note kind="warn" icon="cloud-slash">No internet. The shift closes now and reaches the owner later.</Note>}
    <div className="card">{kv('Opening money', money(seen.float))}{kv('Cash sales', money(seen.sales.reduce((a, b) => a + b, 0)))}
      {seen.moves.map((m, i) => kv(`${m.direction === 'out' ? 'Taken out' : 'Put in'}: ${m.reason}`, `${m.direction === 'out' ? '−' : ''}${money(m.amount_pesewas)}`, i))}
      {kv('Should be there', money(expected))}{kv('You counted', money(counted))}</div>
    <p className={`note ${diff ? 'bad' : ''}`} role="status"><Icon name={diff ? 'warning' : 'check-circle'} /><span>{diff ? `The drawer is ${money(Math.abs(diff))} ${diff < 0 ? 'short' : 'over'}.` : 'The drawer balances.'}</span></p>
    <form className="stack" onSubmit={e => void close(e)} noValidate>
      {diff !== 0 && <label className="f">What happened?<input autoComplete="off" maxLength={200} value={note} onChange={e => setNote(e.target.value)} /></label>}
      {problem && <span className="err" role="alert">{problem}</span>}
      <div className="row"><button type="button" onClick={() => setSeen(null)}>Count again</button><button className="primary" disabled={busy}>Close shift</button></div></form></div>;
}
