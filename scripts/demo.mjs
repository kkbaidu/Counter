import { emitKeypressEvents } from 'node:readline';
import { startFakePaystack } from './fake-paystack.mjs';
import { startNetwork } from './net.mjs';
import { startServers } from './servers.mjs';
import { hash, newCode, plain } from '../apps/api/src/secrets.ts';
import pg from 'pg';

process.loadEnvFile(new URL('../.env', import.meta.url));
// with this, MoMo requests go to a stand-in on this computer instead of Paystack
const pretend = process.argv.includes('--pretend-momo');
if (pretend) process.env.PAYSTACK_URL = (await startFakePaystack()).url;
const stop = await startServers();
const network = await startNetwork();
const db = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'postgres', password: process.env.PG_ADMIN_PASSWORD });
await db.connect();

// one-time codes for the sample shop's tills, as its owner would make them
const codes = [];
for (const till of ['a1', 'a2']) {
  const code = newCode();
  await db.query("INSERT INTO enrolment_code (code_hash, business_id, till_id, expires_at) VALUES ($1,$2,$3, now() + interval '1 hour')",
    [hash(plain(code)), '00000000-0000-4000-8000-000000000001', `00000000-0000-4000-8000-0000000000${till}`]);
  codes.push(code);
}

console.log(`
  Till 1:  http://localhost:5190/?till=MAD-1   code ${codes[0]}
  Till 2:  http://localhost:5190/?till=MAD-2   code ${codes[1]}

  A till asks for its code the first time only.
${pretend ? `
  MoMo is pretend. Under MoMo in the owner screens, save any key that starts sk_test_.
  A number ending 2 asks for the code 1234, 3 is declined, 4 is never approved.
` : ''}
  Owner screens:  http://localhost:5190/office.html

  c = cut or restore the internet     l = lose the reply to the next upload
  s = what the server has             q = quit
`);
const quit = async () => { stop(); await network.close(); await db.end(); process.exit(0); };
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
emitKeypressEvents(process.stdin);
process.stdin.setRawMode?.(true);
process.stdin.on('keypress', async (_, key) => {
  if (key.name === 'c' && !key.ctrl) { network.state.down ? network.restore() : network.cut(); console.log(`internet is ${network.state.down ? 'CUT' : 'back'}`); }
  if (key.name === 'l') { network.state.loseReplies++; console.log('the next upload will be saved, but the till will not hear back'); }
  if (key.name === 's') {
    const r = await db.query(`SELECT (SELECT count(*) FROM sale) sales, (SELECT count(DISTINCT receipt_no) FROM sale) receipts,
      (SELECT coalesce(sum(total_pesewas),0) FROM sale) pesewas, (SELECT count(*) FROM rejected_write) rejected`);
    console.log(r.rows[0], `uploads received: ${network.state.uploads}`);
  }
  if (key.name === 'q' || (key.ctrl && key.name === 'c')) await quit();
});
