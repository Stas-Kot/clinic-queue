import Fastify from 'fastify';
import { pool } from './db.js';
import { callNext, issueTicket, finishCurrent } from './tickets.js';
import { connectBroker } from './broker.js';
import { startRelay } from './relay.js';
import { buildSnapshot } from './snapshot.js';
import { readFile } from 'node:fs/promises';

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

// A doctor calls the next waiting patient of their line.
app.post<{ Params: { doctorId: string } }>(
  '/doctors/:doctorId/call-next',
  async (request, reply) => {
    try {
      const result = await callNext(request.params.doctorId);
      switch (result.outcome) {
        case 'unknown_doctor':
          return reply.code(404).send({ error: 'Unknown doctor' });
        case 'busy':
          return reply.code(409).send({
            error: 'Doctor is busy: complete or skip the current ticket first',
            currentNumber: result.currentNumber,
          });
        case 'empty':
          return { status: 'empty' };
        case 'called':
          return { status: 'called', ticket: result.ticket };
      }
    } catch (error) {
      // Safety net: the partial unique index (one active ticket per doctor)
      // rejects a second active ticket even if the logic above were bypassed.
      if ((error as { code?: string }).code === '23505') {
        return reply.code(409).send({ error: 'Doctor is busy' });
      }
      throw error;
    }
  },
);

// Both actions end the doctor's current ticket; only the final status differs.
function finishRoute(path: string, status: 'completed' | 'skipped') {
  app.post<{ Params: { doctorId: string } }>(
    `/doctors/:doctorId/${path}`,
    async (request, reply) => {
      const result = await finishCurrent(request.params.doctorId, status);
      switch (result.outcome) {
        case 'unknown_doctor':
          return reply.code(404).send({ error: 'Unknown doctor' });
        case 'nothing_active':
          return reply.code(409).send({ error: 'Doctor has no active ticket' });
        case 'finished':
          return { status, ticket: result.ticket };
      }
    },
  );
}

finishRoute('complete', 'completed');
finishRoute('no-show', 'skipped');

// Read-only picture of every line. The Display Service uses it at startup and
// when it detects a gap in the event sequence.
app.get('/snapshot', async () => buildSnapshot());

// The kiosk and doctor pages live next to the service, so the service serves them itself.
for (const page of ['kiosk.html', 'doctor.html']) {
  const file = new URL(`../public/${page}`, import.meta.url);
  app.get(`/${page}`, async (_request, reply) =>
    reply.type('text/html; charset=utf-8').send(await readFile(file, 'utf-8')),
  );
}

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
