import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { env } from './env';

const needsSsl =
  env.NODE_ENV === 'production' &&
  !env.DATABASE_URL.includes('@postgres:') &&
  !env.DATABASE_URL.includes('@localhost') &&
  !env.DATABASE_URL.includes('@127.0.0.1');

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
});

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err);
});

export function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return pool.query<T>(text, params);
}

/**
 * Runs the callback inside a single PostgreSQL transaction (BEGIN ... COMMIT).
 * Automatically rolls back if any error is thrown and always releases the client.
 */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      console.error('Transaction rollback error:', rollbackErr);
    }
    throw err;
  } finally {
    client.release();
  }
}
