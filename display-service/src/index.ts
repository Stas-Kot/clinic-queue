import Fastify from 'fastify';
import { Redis } from 'ioredis';
import { connectBroker } from './broker.js';
import { startConsumer } from './consumer.js';
import { BoardStore } from './redis-store.js';
import { fetchSnapshotWithRetry } from './snapshot-client.js';
import { SseHub } from './sse.js';
import { readFile } from 'node:fs/promises';

const PORT = Number(process.env.PORT ?? 3002);
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

// Fail fast when Redis is down instead of retrying a command for a long time.
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1 });
const store = new BoardStore(redis);
const hub = new SseHub();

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

// Live updates for the waiting-room board.
app.get('/stream', async (request, reply) => {
  reply.hijack(); // we write to the raw response ourselves
  hub.connect(reply.raw, await store.getAll());
  request.raw.on('close', () => reply.raw.end());
});

// The waiting-room page. It lives next to the service, so the service serves it itself.
const boardPage = new URL('../public/board.html', import.meta.url);
app.get('/board.html', async (_request, reply) =>
  reply.type('text/html; charset=utf-8').send(await readFile(boardPage, 'utf-8')),
);

// Startup order matters:
// 1. declare the queue and its binding, so no event can fall between the snapshot and the queue;
// 2. load the snapshot into Redis;
// 3. only then start consuming. Older events are dropped by the sequence rule.
const { connection, channel } = await connectBroker();
await store.replaceAll(await fetchSnapshotWithRetry());
await startConsumer(channel, store, {
  onLineChanged: line => hub.lineChanged(line),
  onBoardReplaced: lines => hub.boardReplaced(lines),
});

// Routes must be registered before listen().
await app.listen({ port: PORT, host: '0.0.0.0' });

const heartbeat = setInterval(() => hub.heartbeat(), 15_000); // keeps idle connections open

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    clearInterval(heartbeat);
    await app.close();
    await connection.close();
    redis.disconnect();
    process.exit(0);
  });
}
