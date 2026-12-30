// Goods coming back (approved mock-up, pos-brief/mockups/stock.html). The sale is never changed.
import { refundFor, RETURN_REASONS } from '@counter/domain';
import { useEffect, useState } from 'react';
import { completeReturn, db, refundSplit, till, type SoldLineRow } from '../db.ts';
import { Icon, Note, useEnter } from '../ui.tsx';
import { money, paidAs } from './pay.tsx';
import { Photo } from './photo.tsx';
import { PinCheck } from './staff.tsx';
import type { Person, State } from './use-till.ts';

type Found = { id: string; receipt_no: string; device_time: string; total_pesewas: number; who: string | null; items: number; photo: string | null };
type Done = Awaited<ReturnType<typeof completeReturn>> & { sale: Found; names: [string, number, number][]; reason: string; approver: string };

const when = (at: string) => new Date(at).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export function Returns({ state, me, shiftId }: { state: State; me: Person; shiftId: string }) {
  const offline = state.sync.state === 'offline';
  const [find, setFind] = useState('');
  const [sales, setSales] = useState<Found[] | null>(null);
  const [sale, setSale] = useState<Found | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const list = useEnter<HTMLDivElement>('.sitem', !!sales && !sale);

  useEffect(() => {
    // with no internet, another till may have taken goods back that this one has not heard of
    void db.getAll<Found>(
      `SELECT s.id, s.receipt_no, s.device_time, s.total_pesewas, p.name AS who,
         (SELECT sum(qty) FROM sale_line WHERE sale_id = s.id) AS items,
         (SELECT r.photo FROM sale_line l JOIN product r ON r.id = l.product_id WHERE l.sale_id = s.id ORDER BY l.line_no LIMIT 1) AS photo
       FROM sale s LEFT JOIN staff p ON p.id = s.staff_id
       WHERE s.receipt_no LIKE ? AND (? = 0 OR s.till_id = ?) ORDER BY s.device_time DESC LIMIT 30`,
      [`%${find.trim()}%`, offline ? 1 : 0, till!.id]).then(setSales);
  }, [find, offline, done]);

  if (done) return <Receipt done={done} state={state} me={me} onClose={() => { setDone(null); setSale(null); setFind(''); }} />;
  if (sale) return <Pick sale={sale} state={state} me={me} shiftId={shiftId} onBack={() => setSale(null)} onDone={setDone} />;
  return <div className="work"><div className="narrow stack"><h1>Returns</h1><p className="muted">Find the sale. The receipt number is at the top of the customer’s receipt.</p>
    {offline && <Note kind="warn" icon="cloud-slash">No internet. You can return sales made on this till.</Note>}
    <input inputMode="numeric" autoComplete="off" aria-label="Receipt number" placeholder="Receipt number, for example 482" value={find} onChange={e => setFind(e.target.value)} />
    <div className="slist" ref={list}>{sales?.map(s => <button className="sitem" key={s.id} onClick={() => setSale(s)}><Photo className="thumb" src={s.photo} />
      <span><b>{s.receipt_no}</b><span className="muted small">{[when(s.device_time), s.who, `${s.items} item${s.items === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</span></span>
      <span className="end"><b>{money(s.total_pesewas)}</b></span></button>)}</div>
    {sales && !sales.length && <p className="muted">No sale with that number.</p>}</div></div>;
}

function Pick({ sale, state, me, shiftId, onBack, onDone }: { sale: Found; state: State; me: Person; shiftId: string; onBack: () => void; onDone: (done: Done) => void }) {
  const [lines, setLines] = useState<SoldLineRow[] | null>(null);
  const [take, setTake] = useState<Record<string, number>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [approving, setApproving] = useState(false);
  const [problem, setProblem] = useState('');
  const [paid, setPaid] = useState('');
  const [split, setSplit] = useState({ cash_pesewas: 0, credit_pesewas: 0, name: '' });
  useEffect(() => {
    void db.getAll<{ method: 'cash' | 'momo' | 'card' | 'credit'; confirmed: number }>('SELECT method, confirmed FROM payment WHERE sale_id = ?', [sale.id])
      .then(all => setPaid([...new Set(all.map(p => paidAs({ method: p.method, confirmed: !!p.confirmed }).replace(/^./, c => c.toLowerCase())))].join(' and ').replace('moMo', 'MoMo')));
    void db.getAll<SoldLineRow>(
      `SELECT l.*, p.photo, (SELECT coalesce(sum(qty), 0) FROM sale_return_line r WHERE r.sale_line_id = l.id) AS returned
       FROM sale_line l LEFT JOIN product p ON p.id = l.product_id WHERE l.sale_id = ? ORDER BY l.line_no`, [sale.id]).then(setLines);
  }, [sale.id]);
  const total = lines?.reduce((s, l) => s + (take[l.id] ? refundFor(l, l.returned, take[l.id]!).amount_pesewas : 0), 0) ?? 0;
  useEffect(() => { void refundSplit(db, sale.id, total).then(setSplit); }, [sale.id, total]);
  if (!lines) return <div className="work" />;
  const picks = lines.filter(l => take[l.id]).map(l => ({ line: l, qty: take[l.id]!, restock: !damaged[l.id] }));
  const refund = total, cash = refund - split.credit_pesewas;
  async function save(approver: Person) {
    setApproving(false);
    try {
      const saved = await completeReturn(sale.id, picks, reason, { staffId: me.id, shiftId, approvedBy: approver.id });
      onDone({ ...saved, sale, reason, approver: approver.name, names: picks.map(p => [p.line.name, p.qty, refundFor(p.line, p.line.returned, p.qty).amount_pesewas]) });
    } catch (e) {
      setProblem(`Return not saved: ${e instanceof Error ? e.message : e}`);
    }
  }
  return <div className="work"><div className="stack">
    <button className="chip" onClick={onBack}><Icon name="arrow-left" /> All sales</button>
    <div><h1>{sale.receipt_no}</h1><p className="muted">{when(sale.device_time)}{sale.who && ` · sold by ${sale.who}`}{paid && ` · paid by ${paid}`}, {money(sale.total_pesewas)}</p></div>
    <div className="cols"><section className="stack">
      <button onClick={() => setTake(Object.fromEntries(lines.map(l => [l.id, l.qty - l.returned])))}><Icon name="receipt" /> Return the whole sale</button>
      <div className="slist">{lines.map(l => { const left = l.qty - l.returned, n = take[l.id] ?? 0; return <div className={`sitem row4 ${left ? '' : 'done-already'}`} key={l.id}>
        <Photo className="thumb" src={l.photo} /><span><b>{l.name}</b><span className="muted small">{l.qty} × {money(l.unit_price_pesewas)}{l.returned > 0 && ` · ${l.returned} already returned`}</span></span>
        <span className="end">{left ? <div className="stepper"><button aria-label={`One fewer returned ${l.name}`} disabled={!n} onClick={() => setTake({ ...take, [l.id]: n - 1 })}><Icon name="minus" bold /></button>
          <output>{n}</output><button aria-label={`One more returned ${l.name}`} disabled={n >= left} onClick={() => setTake({ ...take, [l.id]: n + 1 })}><Icon name="plus" bold /></button></div>
          : <span className="chip">Returned</span>}</span>
        {n > 0 && <div className="extra" role="group" aria-label={`Where ${l.name} goes`}>
          <button aria-pressed={!damaged[l.id]} onClick={() => setDamaged({ ...damaged, [l.id]: false })}><Icon name="arrow-counter-clockwise" /> Back on the shelf</button>
          <button aria-pressed={!!damaged[l.id]} onClick={() => setDamaged({ ...damaged, [l.id]: true })}><Icon name="warning" /> Damaged, don’t sell</button></div>}
      </div>; })}</div></section>
      <section className="card stack side"><span className="muted">Give back in cash</span><p className="due" id="refund">{money(cash)}</p>
        {split.credit_pesewas > 0 && <Note icon="notebook">{money(split.credit_pesewas)} comes off what {split.name} owes.</Note>}
        <b>Why is it coming back?</b><div className="chips">{RETURN_REASONS.map(r => <button key={r} aria-pressed={reason === r} onClick={() => setReason(r)}>{r}</button>)}</div>
        <button className="primary charge" disabled={!picks.length || !reason} onClick={() => setApproving(true)}><Icon name="lock-key" />Manager approval</button>
        <p className="muted small">{!picks.length ? 'Choose what is coming back.' : !reason ? 'Choose a reason.' : 'The original sale stays as it was. The return is a new record.'}</p>
        {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}</section></div></div>
    {approving && <PinCheck title="Manager approval" people={state.people.filter(p => p.role === 'manager')} intro={`Give back ${money(cash)}${split.credit_pesewas ? `, and take ${money(split.credit_pesewas)} off the debt` : ''}.`}
      onClose={() => setApproving(false)} onRight={m => void save(m)} />}
  </div>;
}

function Receipt({ done, state, me, onClose }: { done: Done; state: State; me: Person; onClose: () => void }) {
  const heading = [state.shop?.name, state.branch].filter(Boolean).join(', ');
  const rows = done.names.map(([name, qty, amount]) => [`${qty} × ${name}`, money(amount)] as const);
  const by = `Reason: ${done.reason} · Served by ${me.name} · Approved by ${done.approver}`;
  const title = `Return ${done.returnNo}, ${when(done.at)}, for sale ${done.sale.receipt_no}`;
  function share() {
    const text = [heading, title, '', ...rows.map(([k, v]) => `${k}  ${v}`), '', ...(done.credit ? [`Off the debt  ${money(done.credit)}`] : []), `Given back in cash  ${money(done.refund - done.credit)}`, by].join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  }
  return <div className="work"><div className="narrow stack center">
    <p className="note"><Icon name="check-circle" /><span>Return saved.{done.refund > done.credit && <> Give the customer <b>{money(done.refund - done.credit)}</b> from the drawer.</>}{done.credit > 0 && ` ${money(done.credit)} came off their debt.`}</span></p>
    {state.sync.state === 'offline' && <Note kind="warn" icon="cloud-slash">No internet. The return reaches the owner later.</Note>}
    <div className="receipt paper"><b>{heading}</b><span className="muted">{title}</span><hr />
      {rows.map(([k, v]) => <div className="sum" key={k}><span>{k}</span><span>{v}</span></div>)}<hr />
      {done.credit > 0 && <div className="sum"><span>Off the debt</span><span>{money(done.credit)}</span></div>}
      <div className="sum strong"><span>Given back in cash</span><span>{money(done.refund - done.credit)}</span></div><span className="muted">{by}</span></div>
    <div className="row"><button onClick={() => window.print()}><Icon name="printer" />Print</button><button onClick={share}><Icon name="whatsapp-logo" />WhatsApp</button></div>
    <button className="primary charge" onClick={onClose}>Done</button></div></div>;
}
