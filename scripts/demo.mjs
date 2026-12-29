import { emitKeypressEvents } from 'node:readline';
import { startNetwork } from './net.mjs';
import { startServers } from './servers.mjs';
import pg from 'pg';

process.loadEnvFile(new URL('../.env', import.meta.url));
const stop = await startServers();
const network = await startNetwork();
const db = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'postgres', password: process.env.PG_ADMIN_PASSWORD });
await db.connect();

console.log(`
  Till 1:  http://localhost:5190/?till=MAD-1
  Till 2:  http://localhost:5190/?till=MAD-2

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
