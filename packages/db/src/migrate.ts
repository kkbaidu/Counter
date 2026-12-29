// Applies any migrations the database has not had. Runs as the admin, never as the app.
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const password = process.env.PG_ADMIN_PASSWORD;
if (!password) throw new Error('PG_ADMIN_PASSWORD is not set');
const client = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'postgres', password });
await client.connect();

// The API's two database users. Neither owns anything, so row-level security applies to both.
// Set here, not at first start, so an existing database gets them too.
for (const [role, variable] of [['counter_app', 'PG_APP_PASSWORD'], ['counter_auth', 'PG_AUTH_PASSWORD']] as const) {
  const secret = process.env[variable];
  if (!secret) throw new Error(`${variable} is not set`);
  const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  await client.query(`${exists.rowCount ? 'ALTER' : 'CREATE'} ROLE ${role} LOGIN PASSWORD ${client.escapeLiteral(secret)}`);
}
await migrate(drizzle(client), { migrationsFolder: new URL('../migrations', import.meta.url).pathname });
await client.end();
console.log('database is up to date');
