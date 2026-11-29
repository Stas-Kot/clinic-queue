import Fastify from 'fastify';
import { Redis } from 'ioredis';
import { connectBroker } from './broker.js';
import { fetchSnapshotWithRetry } from './snapshot-client.js';
import { BoardStore } from './redis-store.js';

const PORT = Number(process.env.PORT ?? 3002);
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

// Fail fast when Redis is down instead of retrying a command for a long time.
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 });

const app = Fastify({ logger: true });

// Health check: is the service alive and can it reach Redis?
app.get('/health', async (_request, reply) => {
  try {
    await redis.ping();
    return { status: 'ok' };
  } catch {
    return reply.code(503).send({ status: 'unavailable' });
  }
});

await connectBroker();

await app.listen({ port: PORT, host: '0.0.0.0' });


const store = new BoardStore(redis);
const lines = await fetchSnapshotWithRetry();
await store.replaceAll(lines);
console.log('Board loaded:', lines.map(l => `${l.id}@${l.lastSeq}`).join(', '));