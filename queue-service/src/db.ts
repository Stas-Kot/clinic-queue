import pg from 'pg';

const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://clinic:clinic@localhost:5432/clinic';

export const pool = new pg.Pool({ connectionString: DATABASE_URL });

// Runs `work` inside one transaction: everything succeeds together or is rolled back.
export async function withTransaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release(); // give the connection back to the pool
  }
}
