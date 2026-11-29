import Fastify from 'fastify';
import { Redis } from 'ioredis';
import { connectBroker } from './broker.js';
import { startConsumer } from './consumer.js';
import { BoardStore } from './redis-store.js';
import { fetchSnapshotWithRetry } from './snapshot-client.js';

const PORT = Number(process.env.PORT ?? 3002);
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

// Fail fast when Redis is down instead of retrying a command for a long time.
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 });
const store = new BoardStore(redis);

const app = Fastify({ logger: true });

app.get('/health', async (_request, reply) => {
  try {
    await redis.ping();
    return { status: 'ok' };
  } catch {
    return reply.code(503).send({ status: 'unavailable' });
  }
});

// The current state of all lines, read from Redis.
app.get('/board', async () => store.getAll());

// Startup order matters:
// 1. declare the queue and its binding, so no event can fall between the snapshot and the queue;
// 2. load the snapshot into Redis;
// 3. only then start consuming. Older events are dropped by the sequence rule.
const { connection, channel } = await connectBroker();
await store.replaceAll(await fetchSnapshotWithRetry());
await startConsumer(channel, store, {
  onLineChanged: () => {}, // the SSE layer will plug in here
  onBoardReplaced: () => {},
});

await app.listen({ port: PORT, host: '0.0.0.0' });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    await connection.close();
    redis.disconnect();
    process.exit(0);
  });
}
