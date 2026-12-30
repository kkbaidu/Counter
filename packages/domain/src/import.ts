// Reading a shop's spreadsheet. The office shows the plan and the server makes it again from the
// same rows, so what was checked is what happens. No I/O.
import { toPesewas } from './money.ts';

export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, '');
  const head = s.slice(0, s.search(/\r|\n|$/));
  const sep = [',', ';', '\t'].reduce((a, b) => (head.split(b).length > head.split(a).length ? b : a));
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      rows.push([...row, cell]); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter(r => r.some(c => c.trim()));
}

/** Pesewas, or null. A comma is only taken as marking thousands. */
export function readPrice(text: string): number | null {
  const bare = text.trim().replace(/^(GH₵|GHS|GH¢|¢|₵)\s*/i, '');
  return toPesewas(/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(bare) ? bare.replaceAll(',', '') : bare);
}

export type Field = 'name' | 'price' | 'category' | 'barcode';
const HINTS: [Field, RegExp][] = [
  ['barcode', /barcode|^code$|ean|upc/i], ['name', /name|item|product|description/i],
  ['price', /sell.*price|retail|^price/i], ['category', /categ|group|type|department/i],
];
export function guessColumns(headings: string[]): (Field | null)[] {
  const taken = new Set<Field>();
  return headings.map(h => {
    const found = HINTS.find(([field, hint]) => !taken.has(field) && hint.test(h.trim()))?.[0] ?? null;
    if (found) taken.add(found);
    return found;
  });
}

/** `row` is the line in the person's spreadsheet, whose first line is the headings. */
export type ImportRow = { row: number; name: string; price: string; category: string; barcode: string };
export function toImportRows(body: string[][], columns: (Field | null)[]): ImportRow[] {
  return body.map((cells, i) => {
    const get = (f: Field) => (cells[columns.indexOf(f)] ?? '').trim();
    return { row: i + 2, name: get('name'), price: get('price'), category: get('category'), barcode: get('barcode') };
  });
}

export type Existing = { id: string; name: string; price: number; category: string; barcode: string | null };
export type NewProduct = { row: number; name: string; price: number; category: string; barcode: string | null };
export type Change = { row: number; id: string; name: string; was: number; price: number; category: string; barcode: string | null };
export type Plan = { create: NewProduct[]; update: Change[]; skipped: { row: number; name: string; reason: string }[] };

export const MAX_IMPORT = 5000;
const same = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** `otherBarcodes` are those on cartons and other sizes, which a spreadsheet row cannot take. */
export function planImport(rows: ImportRow[], existing: Existing[], otherBarcodes: string[] = []): Plan {
  const byCode = new Map(existing.filter(p => p.barcode).map(p => [p.barcode!, p]));
  const byName = new Map(existing.map(p => [same(p.name), p]));
  const codeRow = new Map<string, number>(), productRow = new Map<string, number>();
  const plan: Plan = { create: [], update: [], skipped: [] };
  for (const r of rows) {
    const skip = (reason: string) => plan.skipped.push({ row: r.row, name: r.name, reason });
    const price = readPrice(r.price), barcode = r.barcode || null;
    if (!r.name) { skip('No name.'); continue; }
    if (r.name.length > 80 || r.category.length > 40 || (barcode?.length ?? 0) > 40) { skip('Something in this row is too long.'); continue; }
    if (price === null) { skip(r.price ? 'The price is not an amount.' : 'No price.'); continue; }
    if (barcode && codeRow.has(barcode)) { skip(`Same barcode as row ${codeRow.get(barcode)}.`); continue; }
    if (barcode && otherBarcodes.includes(barcode)) { skip('That barcode is on a carton or other size.'); continue; }
    const found = (barcode ? byCode.get(barcode) : undefined) ?? byName.get(same(r.name));
    const key = found?.id ?? same(r.name);
    if (productRow.has(key)) { skip(`Same product as row ${productRow.get(key)}.`); continue; }
    productRow.set(key, r.row);
    if (barcode) codeRow.set(barcode, r.row);
    if (!found) { plan.create.push({ row: r.row, name: r.name, price, category: r.category, barcode }); continue; }
    // an empty cell leaves what is there
    const category = r.category || found.category, code = barcode ?? found.barcode;
    if (price !== found.price || category !== found.category || code !== found.barcode) {
      plan.update.push({ row: r.row, id: found.id, name: found.name, was: found.price, price, category, barcode: code });
    }
  }
  return plan;
}
