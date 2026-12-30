// The debt book at the till: who owes, and taking a repayment.
import { toPesewas } from '@counter/domain';
import { useEffect, useState, type FormEvent } from 'react';
import { customers, db, repay, type Customer } from '../db.ts';
import { Dialog } from '../ui.tsx';
import { CustomerRow } from './customer.tsx';
import { money } from './pay.tsx';
import type { Person } from './use-till.ts';

const METHODS = [['cash', 'Cash'], ['momo', 'MoMo'], ['card', 'Card']] as const;

export function Debts({ me, shiftId }: { me: Person; shiftId: string }) {
  const [all, setAll] = useState<Customer[] | null>(null);
  const [find, setFind] = useState('');
  const [chosen, setChosen] = useState<Customer | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    const read = () => void customers().then(setAll);
    db.onChangeWithCallback({ onChange: read }, { tables: ['customer', 'debt_entry', 'sale', 'payment', 'sale_return'], signal: stop.signal, throttleMs: 100 });
    read();
    return () => stop.abort();
  }, []);
  const q = find.trim().toLowerCase();
  return <div className="work"><div className="narrow stack"><h1>Credit</h1>
    <input autoComplete="off" aria-label="Find a customer" placeholder="Name or phone" value={find} onChange={e => setFind(e.target.value)} />
    {all?.filter(c => c.name.toLowerCase().includes(q) || c.phone.includes(q)).map(c => <CustomerRow key={c.id} c={c} onPick={() => setChosen(c)} />)}
    {all && !all.length && <p className="muted">Nobody is in the book yet. A customer is added when you first sell to them on credit.</p>}</div>
    {chosen && <Repay customer={chosen} onClose={() => setChosen(null)} onSave={async (method, amount, reference) => {
      await repay(chosen.id, method, amount, reference, { staffId: me.id, shiftId });
      setChosen(null);
    }} />}</div>;
}

function Repay({ customer, onClose, onSave }: { customer: Customer; onClose: () => void; onSave: (method: 'cash' | 'momo' | 'card', amount: number, reference: string) => Promise<void> }) {
  const [typed, setTyped] = useState('');
  const [method, setMethod] = useState<'cash' | 'momo' | 'card'>('cash');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const amount = toPesewas(typed);
  const owes = Math.max(0, customer.owes_pesewas);
  const ready = !!amount && amount > 0 && amount <= owes && (method !== 'momo' || !!reference.trim());
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    await onSave(method, amount, reference.trim());
  }
  return <Dialog title="Take a payment" onClose={onClose}><form className="stack" onSubmit={e => void submit(e)}>
    <div><p className="muted">{customer.name} owes</p><p className="due">{money(owes)}</p></div>
    <label className="f">Amount paid now (GH₵)<input className="tender" inputMode="decimal" autoComplete="off" data-focus value={typed} onChange={e => setTyped(e.target.value)} /></label>
    <div className="nets" role="group" aria-label="Paid by">{METHODS.map(([m, name]) => <button type="button" key={m} aria-pressed={m === method} onClick={() => setMethod(m)}>{name}</button>)}</div>
    {method === 'momo' && <label className="f">Transaction ID from the shop’s MoMo message<input autoComplete="off" maxLength={60} value={reference} onChange={e => setReference(e.target.value)} /></label>}
    {!!amount && amount > owes && <span className="err" role="alert">That is more than they owe.</span>}
    <button className="primary charge" disabled={!ready || busy}>Save payment</button></form></Dialog>;
}
