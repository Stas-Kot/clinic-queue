import Fastify from 'fastify';
import pg from 'pg';

const PORT = Number(process.env.PORT ?? 3001);
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://clinic:clinic@localhost:5432/clinic';

// A pool keeps several database connections open and reuses them.
const pool = new pg.Pool({ connectionString: DATABASE_URL });

const app = Fastify({ logger: true });

// Health check: is the service alive and can it reach Postgres?
app.get('/health', async (_request, reply) => {
  try {
    await pool.query('SELECT 1');
    return { status: 'ok' };
  } catch {
    return reply.code(503).send({ status: 'unavailable' });
  }
});

// 0.0.0.0 lets the service accept connections from outside its Docker container.
await app.listen({ port: PORT, host: '0.0.0.0' });
