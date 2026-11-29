import type amqp from 'amqplib';
import { pool } from './db.js';
import { EXCHANGE } from './broker.js';

const BATCH_SIZE = 50;
const IDLE_MS = 500;

interface OutboxRow {
  id: string;
  event_id: string;
  line_id: string;
  seq: string;
  type: string;
  payload: Record<string, unknown>;
  created_at: Date;
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

// Publishes one message and waits until the broker confirms it.
function publish(channel: amqp.ConfirmChannel, row: OutboxRow): Promise<void> {
  const message = {
    eventId: row.event_id,
    lineId: row.line_id,
    seq: Number(row.seq), // pg returns bigint as a string
    type: row.type,
    occurredAt: row.created_at.toISOString(),
    data: row.payload,
  };
  const routingKey = `${row.type}.${row.line_id}`; // e.g. ticket.issued.family

  return new Promise((resolve, reject) => {
    channel.publish(
      EXCHANGE,
      routingKey,
      Buffer.from(JSON.stringify(message)),
      { persistent: true, contentType: 'application/json', messageId: row.event_id },
      error => (error ? reject(error) : resolve())
    );
  });
}

// Takes a batch of unpublished events in order, publishes them, marks them as published.
// Plain FOR UPDATE (not SKIP LOCKED): a second relay would wait instead of overtaking,
// so events always leave in order.
async function relayBatch(channel: amqp.ConfirmChannel): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<OutboxRow>(
      `SELECT id, event_id, line_id, seq, type, payload, created_at
       FROM outbox
       WHERE published_at IS NULL
       ORDER BY id
       LIMIT $1
       FOR UPDATE`,
      [BATCH_SIZE]
    );
    for (const row of rows) {
      await publish(channel, row);
      await client.query('UPDATE outbox SET published_at = now() WHERE id = $1', [row.id]);
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Starts the relay loop. Returns a function that stops it.
export function startRelay(channel: amqp.ConfirmChannel): () => Promise<void> {
  let stopped = false;

  const loop = (async () => {
    while (!stopped) {
      let published = 0;
      try {
        published = await relayBatch(channel);
      } catch (error) {
        console.error('Relay error, will retry:', error);
      }
      if (published === 0) await sleep(IDLE_MS);
    }
  })();

  return async () => {
    stopped = true;
    await loop;
  };
}
