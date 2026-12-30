// Cash, then the receipt.
import { ratesOn, toPesewas, type PricedSale } from '@counter/domain';
import { useState } from 'react';
import { completeSale, type CartLine, type SoldBy } from '../db.ts';
import { Dialog, Icon, Note } from '../ui.tsx';
import { Photo } from './photo.tsx';
import type { Shop } from './use-till.ts';

export type Line = CartLine & { key: string; photo: string | null };
export type Done = Awaited<ReturnType<typeof completeSale>> & { lines: Line[]; priced: PricedSale };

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

export function Pay({ lines, priced, by, onPaid, onClose }:
  { lines: Line[]; priced: PricedSale; by: SoldBy; onPaid: (done: Done) => void; onClose: () => void }) {
  const total = priced.total_pesewas;
  const [typed, setTyped] = useState((total / 100).toFixed(2));
  const [fresh, setFresh] = useState(true); // the first key replaces the suggested amount
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState('');
  const cash = toPesewas(typed);
  const short = cash === null || cash < total;
  const quick = [...new Set([total, ...[1000, 5000, 20000].map(n => Math.ceil(total / n) * n)])];
  const set = (text: string) => { setTyped(text); setFresh(false); };
  function key(k: string) {
    const from = fresh ? '' : typed;
    if (k === 'del') return set(typed.slice(0, -1));
    const next = from + k;
    if (/^\d*(\.\d{0,2})?$/.test(next)) set(next);
  }
  async function complete() {
    if (short || saving) return;
    setSaving(true);
    try {
      // the sale leaves the screen only after it is committed to this till's database
      onPaid({ ...(await completeSale(lines, cash, by)), lines, priced });
    } catch (e) {
      setProblem(`Sale not saved: ${e instanceof Error ? e.message : e}`);
      setSaving(false);
    }
  }
  return <Dialog title="Payment" onClose={onClose} wide>
    <div className="pay">
      <section className="order"><h2>Order</h2>
        <div className="items">{lines.map(l => <div className="item" key={l.key}><Photo src={l.photo} />
          <span>{l.name}<br /><span className="muted small">{l.qty} × {money(l.unit_price_pesewas)}</span></span><b>{money(l.qty * l.unit_price_pesewas)}</b></div>)}
          {priced.discount_pesewas > 0 && <div className="sum"><span>Discount</span><span>−{money(priced.discount_pesewas)}</span></div>}</div>
        <div className="dueblock"><p className="muted">Amount due</p><p className="due">{money(total)}</p></div></section>
      <form className="stack" onSubmit={e => { e.preventDefault(); void complete(); }}>
        <label className="f"><span className="sr">Cash received</span>
          <input className="tender" inputMode="decimal" autoComplete="off" data-focus value={typed} onFocus={e => e.target.select()} onChange={e => set(e.target.value)} /></label>
        <div className="row">{quick.map((v, i) => <button type="button" key={v} onClick={() => set((v / 100).toFixed(2))}>{i ? money(v).replace('.00', '') : 'Exact'}</button>)}</div>
        <div className="keys">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'].map(k =>
          <button type="button" key={k} aria-label={k === 'del' ? 'Delete' : undefined} onClick={() => key(k)}>{k === 'del' ? <Icon name="backspace" bold /> : k}</button>)}</div>
        <div className="change"><span>{cash !== null && cash < total ? 'Still to pay' : 'Change'}</span><strong>{money(cash === null ? 0 : Math.abs(cash - total))}</strong></div>
        {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}
        <button className="primary charge" disabled={short || saving}><Icon name="check" bold />Complete sale</button>
      </form>
    </div>
  </Dialog>;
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
  const sums = [['Total', money(sale.total_pesewas)], ['Cash', money(done.cash)], ['Change', money(done.change)]] as const;
  /** Opens WhatsApp with the receipt typed out; the cashier picks who gets it and presses send. */
  function share() {
    const text = [heading, tin, `Receipt ${done.receipt}, ${when}`, done.servedBy && `Served by ${done.servedBy}`, '',
      ...items.map(([name, amount]) => `${name}  ${amount}`), '',
      ...[...off, ...taxes, ...sums].map(([k, v]) => `${k}  ${v}`)].filter((line, i, all) => line || (i > 1 && all[i - 1] !== '')).join('\n');
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  }
  return <Dialog title="Sale complete" onClose={onClose}>
    <div className="center stack"><div className="tick"><Icon name="check" bold /></div>
      <p className="due">{money(sale.total_pesewas)}</p><p className="muted">{done.change ? `Change ${money(done.change)}` : 'Paid exactly'}</p></div>
    {offline && <Note kind="warn" icon="cloud-slash">Saved on this till. It will sync when the internet returns.</Note>}
    <div className="receipt"><b>{heading}</b>
      {tin && <span>{tin}</span>}
      <span className="muted">Receipt {done.receipt} · {when}</span>
      {done.servedBy && <span className="muted">Served by {done.servedBy}</span>}<hr />
      {items.map(([name, amount, key]) => <div className="sum" key={key}><span>{name}</span><span>{amount}</span></div>)}<hr />
      {[...off, ...taxes].map(([k, v]) => row(k, v))}
      {row('Total', sums[0][1], true)}
      {sums.slice(1).map(([k, v]) => row(k, v))}</div>
    <div className="row"><button onClick={() => window.print()}><Icon name="printer" />Print</button><button onClick={share}><Icon name="whatsapp-logo" />WhatsApp</button></div>
    <button className="primary charge" data-focus onClick={onClose}>New sale</button>
  </Dialog>;
}
