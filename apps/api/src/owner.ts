// Makes an account and gives it a role in one business. Run by whoever runs the server.
import pg from 'pg';
import { makeAuth } from './auth.ts';
import { connect, env } from './database.ts';

export async function createOwner(p: { email: string; password: string; name: string; businessId: string; role?: string }) {
  const auth = connect('counter_auth', env('PG_AUTH_PASSWORD'));
  const admin = new pg.Client({ host: '127.0.0.1', port: 55432, database: 'counter', user: 'postgres', password: env('PG_ADMIN_PASSWORD') });
  try {
    // checked before the account is made, so a mistake does not leave an account that belongs nowhere
    await admin.connect();
    if (!(await admin.query('SELECT 1 FROM business WHERE id::text = $1', [p.businessId])).rowCount) {
      throw new Error('There is no business with that id. Press Enter at that question for the sample shop.');
    }
    if ((await admin.query('SELECT 1 FROM "user" WHERE email = lower($1)', [p.email])).rowCount) {
      throw new Error('That email already has an account.');
    }
    const { user } = await makeAuth(auth, { allowSignUp: true }).api.signUpEmail({ body: { email: p.email, password: p.password, name: p.name } });
    await admin.query('INSERT INTO membership (business_id, user_id, role) VALUES ($1,$2,$3)', [p.businessId, user.id, p.role ?? 'owner']);
  } finally {
    await Promise.all([auth.end(), admin.end()]);
  }
}
