import { randomUUID } from 'node:crypto';
import type pg from 'pg';

// Records an event in the outbox, inside the caller's transaction.
// The event gets the next per-line sequence number. Updating the line row also
// locks it, so events for one line are always written one at a time, in order.
export async function recordEvent(
  client: pg.PoolClient,
  lineId: string,
  type: string,
  payload: Record<string, unknown>
): Promise<void> {
  const bumped = await client.query<{ event_seq: string }>(
    `UPDATE lines SET event_seq = event_seq + 1
     WHERE id = $1
     RETURNING event_seq`,
    [lineId]
  );
  const seq = bumped.rows[0]!.event_seq;

  await client.query(
    `INSERT INTO outbox (event_id, line_id, seq, type, payload)
     VALUES ($1, $2, $3, $4, $5)`,
    [randomUUID(), lineId, seq, type, JSON.stringify(payload)]
  );
}
