import pg from 'pg';

export const env = (name: string) => process.env[name] ?? (() => { throw new Error(`${name} is not set`); })();

export function connect(user: 'counter_app' | 'counter_auth', password: string) {
  const pool = new pg.Pool({ host: '127.0.0.1', port: 55432, database: 'counter', user, password });
  pool.on('error', e => console.error('database connection lost:', e.message));
  return pool;
}

/** Runs `work` in one transaction that can see only this business's rows. */
export async function asBusiness<T>(pool: pg.Pool, businessId: string, work: (db: pg.PoolClient) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SELECT set_config('app.business_id', $1, true)", [businessId]);
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally {
    db.release();
  }
}
