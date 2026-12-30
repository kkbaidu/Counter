// Bringing a spreadsheet in: choose it, say what each column is, check, import.
import { guessColumns, MAX_IMPORT, parseCsv, planImport, toImportRows, type Field, type ImportRow } from '@counter/domain';
import { useState, type ReactNode } from 'react';
import { Icon, Note, useOnline } from '../ui.tsx';
import { money, type Product } from './products.tsx';

const FIELDS: [Field | '', string][] = [['name', 'Name'], ['price', 'Price'], ['category', 'Category'], ['barcode', 'Barcode'], ['', 'Leave out']];
type Result = { added: number; updated: number; skipped: number };
type Step =
  | { at: 'choose' }
  | { at: 'match' | 'check'; table: string[][]; columns: (Field | null)[] }
  | { at: 'done'; result: Result };

export function Import({ products, vat, send, onDone }: {
  products: Product[]; vat: boolean; send: (rows: ImportRow[]) => Promise<Result | string>; onDone: (show: string) => void;
}) {
  const [step, setStep] = useState<Step>({ at: 'choose' });
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const online = useOnline();

  async function choose(file: File) {
    setProblem('');
    if (file.size > 2_000_000) return setProblem('That file is too large. Split it into smaller ones.');
    const bytes = await file.arrayBuffer();
    let text: string;
    // Excel on Windows often saves CSV in an older encoding
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
    const table = parseCsv(text);
    if (table.length < 2) return setProblem('There are no products in that file. The first line should be the headings.');
    if (table.length - 1 > MAX_IMPORT) return setProblem(`One file can hold ${MAX_IMPORT} products. Split it into smaller ones.`);
    setStep({ at: 'match', table, columns: guessColumns(table[0]!) });
  }
  function template() {
    const url = URL.createObjectURL(new Blob(['Name,Price,Category,Barcode\r\n'], { type: 'text/csv' }));
    Object.assign(document.createElement('a'), { href: url, download: 'products.csv' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const n = step.at === 'choose' ? 0 : step.at === 'match' ? 1 : step.at === 'check' ? 2 : 3;
  const page = (body: ReactNode) => <div className="narrow"><h1>Import products</h1>
    {n < 3 && <ol className="steps3">{['Choose file', 'Match columns', 'Check'].map((s, i) => <li key={s} aria-current={i === n ? 'step' : undefined}><b>{i + 1}</b>{s}</li>)}</ol>}
    {!online && <Note kind="warn" icon="cloud-slash">No internet. You can look, but not import. Your tills keep selling.</Note>}
    {problem && <Note kind="bad" icon="warning-circle">{problem}</Note>}{body}</div>;

  if (step.at === 'choose') return page(<>
    <label className="drop-zone"><Icon name="file-csv" /><b>Choose your spreadsheet</b>
      <span className="muted">A CSV file. In Excel or Google Sheets, use “Save as” or “Download” and pick CSV.</span>
      <input type="file" accept=".csv,text/csv" aria-label="Choose your spreadsheet" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void choose(f); }} /></label>
    <span className="links"><button onClick={() => onDone('All')}>Back to products</button><button onClick={template}><Icon name="download-simple" /> Get a blank template</button></span>
  </>);

  if (step.at === 'done') return page(<div className="card done stack"><div className="tick"><Icon name="check" bold /></div>
    <h2>{step.result.added} added, {step.result.updated} updated</h2>
    {step.result.skipped > 0 && <p className="muted">{step.result.skipped} rows were skipped. Fix them in your file and import it again: nothing is added twice.</p>}
    {step.result.added > 0 && <p className="muted">The new ones have no photo yet. Add photos to the ones you sell most first.</p>}
    <span className="links">{step.result.added > 0 && <button className="primary" onClick={() => onDone('No photo')}>Add photos</button>}<button onClick={() => onDone('All')}>See all products</button></span></div>);

  const { table, columns } = step;
  const has = (f: Field) => columns.includes(f);
  if (step.at === 'match') return page(<>
    <p className="muted">We guessed what each column is. Change any that are wrong.</p>
    <div className="card match">{table[0]!.map((heading, i) => <Column key={i} heading={heading} example={table[1]![i] ?? ''} value={columns[i] ?? ''}
      onChange={v => setStep({ ...step, columns: columns.map((c, k) => k === i ? v || null : v && c === v ? null : c) })} />)}</div>
    {!(has('name') && has('price')) && <Note kind="warn" icon="info">Say which column is the name and which is the price.</Note>}
    <div className="row"><button onClick={() => setStep({ at: 'choose' })}>Back</button>
      <button className="primary" disabled={!has('name') || !has('price')} onClick={() => setStep({ ...step, at: 'check' })}>Continue</button></div>
  </>);

  const rows = toImportRows(table.slice(1), columns);
  const plan = planImport(rows, products, products.flatMap(p => p.sizes.map(s => s.barcode ?? '').filter(Boolean)));
  const count = plan.create.length + plan.update.length;
  const prices = plan.update.filter(u => u.price !== u.was);
  async function run() {
    setBusy(true);
    setProblem('');
    const got = await send(rows);
    setBusy(false);
    if (typeof got === 'string') setProblem(got); else setStep({ at: 'done', result: got });
  }
  return page(<>
    <div className="sums">{([[plan.create.length, 'new'], [plan.update.length, 'changed'], [plan.skipped.length, 'skipped']] as const).map(([v, label]) =>
      <div className="card" key={label}><b>{v}</b><span className="muted">{label}</span></div>)}</div>
    {plan.skipped.length > 0 && <div className="card"><h2>Skipped rows</h2><div className="feed">{plan.skipped.slice(0, 50).map(s =>
      <div className="ev warn" key={s.row}><span className="ib"><Icon name="warning" /></span><span><b>Row {s.row}{s.name && `: ${s.name}`}</b><br /><span className="small">{s.reason}</span></span></div>)}</div>
      {plan.skipped.length > 50 && <p className="muted small">and {plan.skipped.length - 50} more</p>}</div>}
    {prices.length > 0 && <div className="card"><h2>Price changes</h2><p className="muted small">These products are already in your list.</p>
      {prices.slice(0, 20).map(u => <div className="kv" key={u.id}><span>{u.name}</span><b>{money(u.was)} → {money(u.price)}</b></div>)}
      {prices.length > 20 && <p className="muted small">and {prices.length - 20} more</p>}</div>}
    {vat && plan.create.length > 0 && <p className="note"><Icon name="percent" /><span>New products are set to standard tax. Change any exempt ones afterwards.</span></p>}
    <div className="row"><button onClick={() => setStep({ ...step, at: 'match' })}>Back</button>
      <button className="primary" disabled={busy || !online || !count} onClick={() => void run()}>{count ? `Import ${count} product${count > 1 ? 's' : ''}` : 'Nothing to import'}</button></div>
  </>);
}

function Column({ heading, example, value, onChange }: { heading: string; example: string; value: Field | ''; onChange: (v: Field | '') => void }) {
  return <><b>{heading || 'No heading'}</b><span className="muted eg">e.g. {example}</span>
    <select aria-label={`What is the column ${heading}?`} value={value} onChange={e => onChange(e.target.value as Field | '')}>
      {FIELDS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></>;
}
