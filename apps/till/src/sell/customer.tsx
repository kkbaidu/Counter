// A customer of the debt book, as a row: what they owe against their limit.
import type { Customer } from '../db.ts';
import { Icon } from '../ui.tsx';
import { money } from './pay.tsx';
import { Face } from './staff.tsx';

export const dueText = (c: Pick<Customer, 'owes_pesewas' | 'due_on' | 'days_late'>) =>
  c.days_late ? `${c.days_late} day${c.days_late === 1 ? '' : 's'} late`
    : c.owes_pesewas > 0 && c.due_on ? `Due ${new Date(c.due_on).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Nothing owed';

export const Meter = ({ c }: { c: Pick<Customer, 'owes_pesewas' | 'limit_pesewas' | 'days_late'> }) =>
  <span className="meter" role="img" aria-label={`${money(Math.max(0, c.owes_pesewas))} of ${money(c.limit_pesewas)} limit`}>
    <i className={c.days_late ? 'late' : ''} style={{ width: `${Math.min(100, Math.max(0, c.owes_pesewas) / (c.limit_pesewas || 1) * 100)}%` }} /></span>;

export function CustomerRow({ c, onPick }: { c: Customer; onPick: () => void }) {
  return <button type="button" className="cust" onClick={onPick}><Face person={c} small /><b>{c.name}</b><b className="r">{money(Math.max(0, c.owes_pesewas))}</b>
    <Meter c={c} />
    <span className="small muted sub">{c.days_late ? <span className="chip bad"><Icon name="warning" bold />{dueText(c)}</span> : dueText(c)} · limit {money(c.limit_pesewas)}</span></button>;
}
