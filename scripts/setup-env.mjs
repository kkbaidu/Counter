// Writes .env with random local-only secrets. Nothing is typed in and nothing is committed.
import { existsSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const file = new URL('../.env', import.meta.url);
if (existsSync(file)) console.log('.env already exists, left as it is');
else {
  const secret = () => randomBytes(24).toString('hex');
  writeFileSync(file, `PG_ADMIN_PASSWORD=${secret()}
PG_REPLICATION_PASSWORD=${secret()}
PG_STORAGE_PASSWORD=${secret()}
PS_JWT_K=${randomBytes(32).toString('base64url')}
`, { mode: 0o600 });
  console.log('wrote .env');
}
