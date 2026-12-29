import { registerSW } from 'virtual:pwa-register';
import { priceSale } from '@counter/domain';
import { completeSale, connect, db, enrol, loadTill, queueLength, shop, till, type CartLine } from './db.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const money = (p: number) => 'GH₵' + (p / 100).toFixed(2);
const el = (tag: string, text: string) => Object.assign(document.createElement(tag), { textContent: text });
let cart: CartLine[] = [];
let saving = false;
let settings: Awaited<ReturnType<typeof shop>> = null;

registerSW({ immediate: true });

function drawCart() {
  $('cart').replaceChildren(...cart.map(l => el('li', `${l.qty} × ${l.name}  ${money(l.qty * l.unit_price_pesewas)}`)));
  const total = !cart.length ? 0 : settings ? priceSale({ ...settings, lines: cart, date: new Date().toISOString().slice(0, 10) }).total_pesewas : null;
  $('total').textContent = total === null ? '…' : money(total);
  $<HTMLButtonElement>('complete').disabled = saving || !cart.length || !settings || !till || till.revoked;
}

$<HTMLFormElement>('enrol').onsubmit = async event => {
  event.preventDefault();
  $('enrol-error').textContent = '';
  try {
    await enrol($<HTMLInputElement>('code').value);
    location.reload(); // starts sync afresh as this till
  } catch (e) {
    $('enrol-error').textContent = e instanceof Error ? e.message : String(e);
  }
};

function drawTill() {
  $('till').textContent = till?.code ?? '';
  $('enrol').hidden = !!till && !till.revoked;
}

// The sale leaves the screen only after it is committed to the till's database: an empty
// cart tells the cashier it is safe to close the lid or lose power.
$('complete').onclick = async () => {
  saving = true;
  drawCart();
  try {
    await completeSale(cart);
    cart = [];
  } catch (e) {
    alert(`Sale not saved: ${e}`);
  }
  saving = false;
  drawCart();
};

let drawing = false, again = false;
async function draw() {
  if (drawing) { again = true; return; }
  drawing = true;
  do {
    again = false;
    await loadTill();
    drawTill();
    drawCart();
    const waiting = await queueLength();
    const rejected = await db.getAll<{ receipt_no: string; reason: string }>('SELECT receipt_no, reason FROM rejected_write WHERE till_id = ? ORDER BY receipt_no', [till?.id ?? '']);
    const status = db.currentStatus;
    const [state, text] = !till ? ['offline', 'Not enrolled.']
      : till.revoked ? ['problem', `This till has been turned off. Ask the owner. ${waiting} sale(s) waiting.`]
      : rejected.length ? ['problem', `Problem: ${rejected.length} sale(s) refused. A manager must look.`]
      : !status.connected ? ['offline', `Offline. ${waiting} sale(s) waiting.`]
      : waiting ? ['waiting', `Sending. ${waiting} sale(s) waiting.`]
      : status.hasSynced ? ['synced', 'Synced'] : ['waiting', 'Downloading the shop…'];
    Object.assign($('sync'), { textContent: text }).dataset.state = state;
    $('problems').replaceChildren(...rejected.map(r => el('li', `${r.receipt_no}: ${r.reason}`)));
    const sales = await db.getAll<{ receipt_no: string; total_pesewas: number }>('SELECT receipt_no, total_pesewas FROM sale ORDER BY device_time DESC LIMIT 30');
    $('count').textContent = `(${(await db.get<{ n: number }>('SELECT COUNT(*) AS n FROM sale')).n})`;
    $('sales').replaceChildren(...sales.map(s => el('li', `${s.receipt_no}  ${money(s.total_pesewas)}`)));
  } while (again);
  drawing = false;
}

async function drawProducts() {
  settings = await shop();
  drawCart();
  const products = await db.getAll<{ id: string; name: string; price_pesewas: number; tax_class: CartLine['tax_class'] }>('SELECT * FROM product ORDER BY name');
  $('products').replaceChildren(...products.map(p => {
    const b = el('button', `${p.name}  ${money(p.price_pesewas)}`) as HTMLButtonElement;
    b.onclick = () => {
      if (saving) return;
      const line = cart.find(l => l.product_id === p.id);
      if (line) line.qty++; else cart.push({ product_id: p.id, name: p.name, qty: 1, unit_price_pesewas: p.price_pesewas, tax_class: p.tax_class });
      drawCart();
    };
    return b;
  }));
}

await db.init();
await loadTill();
drawTill();
drawCart();
db.onChangeWithCallback({ onChange: () => { void drawProducts(); void draw(); } }, { tables: ['product', 'business', 'tax_rate', 'sale', 'rejected_write', 'ps_crud'], rawTableNames: true, throttleMs: 100 } as any);
db.registerListener({ statusChanged: () => void draw() });
await drawProducts();
await draw();
if (till && !till.revoked) void connect();

// ask the browser not to evict the database, and say so if it refuses
if (!(await navigator.storage.persisted()) && !(await navigator.storage.persist())) {
  Object.assign($('storage'), { hidden: false, textContent: 'This browser may clear unsynced sales if it runs low on space. Install the app and sync often.' });
}

// for the automated tests and the demo only
Object.assign(window, { counter: { db, completeSale, queueLength } });
