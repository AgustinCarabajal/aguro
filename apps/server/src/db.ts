import pg from 'pg';
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://aguro:aguro@localhost:5432/aguro' });
export type Q = Pick<pg.PoolClient, 'query'>;

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string, public extra?: Record<string, unknown>) { super(message ?? code); }
}

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const r = await fn(c); await c.query('COMMIT'); return r; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}
