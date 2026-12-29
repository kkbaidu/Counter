// Applies any migrations the database has not had. Runs as the admin, never as the app.
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const password = process.env.PG_ADMIN_PASSWORD;
if (!password) throw new Error('PG_ADMIN_PASSWORD is not set');
const client = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'postgres', password });
await client.connect();
await migrate(drizzle(client), { migrationsFolder: new URL('../migrations', import.meta.url).pathname });
await client.end();
console.log('database is up to date');
