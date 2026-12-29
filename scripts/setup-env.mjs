// Writes .env with random local-only secrets. Nothing is typed in and nothing is committed.
// Names already in the file are left as they are.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const file = new URL('../.env', import.meta.url);
const secret = () => randomBytes(24).toString('hex');
const wanted = {
  PG_ADMIN_PASSWORD: secret,
  PG_APP_PASSWORD: secret,
  PG_AUTH_PASSWORD: secret,
  BETTER_AUTH_SECRET: secret,
  PG_REPLICATION_PASSWORD: secret,
  PG_STORAGE_PASSWORD: secret,
  PS_JWT_K: () => randomBytes(32).toString('base64url'),
};
if (!existsSync(file)) writeFileSync(file, '', { mode: 0o600 });
const have = readFileSync(file, 'utf8');
const missing = Object.entries(wanted).filter(([name]) => !new RegExp(`^${name}=`, 'm').test(have));
appendFileSync(file, missing.map(([name, make]) => `${name}=${make()}\n`).join(''));
console.log(missing.length ? `added to .env: ${missing.map(([name]) => name).join(', ')}` : '.env already complete');
