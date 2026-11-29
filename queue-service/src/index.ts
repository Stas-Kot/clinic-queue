import Fastify from 'fastify';
import { pool } from './db.js';
import { issueTicket } from './tickets.js';
import { connectBroker } from './broker.js';
import { startRelay } from './relay.js';

const PORT = Number(process.env.PORT ?? 3001);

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

// A patient takes a number for a line. The kiosk needs the number in the response.
app.post<{ Body: { lineId: string } }>(
  '/tickets',
  {
    schema: {
      body: {
        type: 'object',
        required: ['lineId'],
        properties: { lineId: { type: 'string', minLength: 1 } },
      },
    },
  },
  async (request, reply) => {
    const ticket = await issueTicket(request.body.lineId);
    if (!ticket) {
      return reply.code(404).send({ error: 'Unknown line' });
    }
    return reply.code(201).send(ticket);
  }
);

const { connection, channel } = await connectBroker();
const stopRelay = startRelay(channel);

// On shutdown, finish the current batch, then close the connections.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await stopRelay();
    await app.close();
    await connection.close();
    await pool.end();
    process.exit(0);
  });
}

await app.listen({ port: PORT, host: '0.0.0.0' });
