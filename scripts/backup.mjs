// Backup and restore of the local database (rehearsal for the plan's "a database restore has been rehearsed").
//   pnpm backup                        writes backups/counter-<time>.dump
//   pnpm backup:restore <file> --yes   replaces the whole database with that file
// A backup holds customers' names and phones: keep it private. It is only usable with the same .env, because
// payment keys and authenticator secrets in it are locked with BETTER_AUTH_SECRET.
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, statSync } from 'node:fs';

const compose = (args, stdio = ['ignore', 'inherit', 'inherit']) => {
  const done = spawnSync('docker', ['compose', ...args], { stdio });
  if (done.status !== 0) { console.error(`\nstopped: docker compose ${args.join(' ')} failed`); process.exit(1); }
};
const psql = sql => compose(['exec', '-T', 'postgres', 'psql', '-q', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'postgres', '-c', sql]);
const [what, file, yes] = process.argv.slice(2);

if (what === 'save') {
  mkdirSync('backups', { recursive: true, mode: 0o700 });
  const to = `backups/counter-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.dump`;
  const out = openSync(to, 'wx', 0o600);
  compose(['exec', '-T', 'postgres', 'pg_dump', '-U', 'postgres', '-Fc', 'counter'], ['ignore', out, 'inherit']);
  closeSync(out);
  console.log(`saved ${to} (${Math.round(statSync(to).size / 1024)} KB)`);
} else if (what === 'restore' && file && yes === '--yes') {
  const dump = openSync(file, 'r');
  compose(['stop', 'powersync']);
  // the sync service rebuilds its own copy from the restored database
  psql(`SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE database = 'counter'`);
  for (const sql of ['DROP DATABASE counter WITH (FORCE)', 'CREATE DATABASE counter',
    'DROP DATABASE powersync_storage WITH (FORCE)', 'CREATE DATABASE powersync_storage OWNER powersync_storage']) psql(sql);
  compose(['exec', '-T', 'postgres', 'pg_restore', '-U', 'postgres', '-d', 'counter', '--exit-on-error'], [dump, 'inherit', 'inherit']);
  compose(['up', '-d', '--wait', 'powersync']);
  console.log('restored');
} else {
  console.log('use: pnpm backup   or   pnpm backup:restore <file> --yes   (restoring replaces the whole database)');
  process.exit(1);
}
