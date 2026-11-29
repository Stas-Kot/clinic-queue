import { randomUUID } from 'node:crypto';
import { withTransaction } from './db.js';
import { serviceDate } from './clinic-time.js';
import { recordEvent } from './outbox.js';

export interface Ticket {
  id: string;
  lineId: string;
  serviceDate: string;
  number: number;
  status: 'waiting';
}

// Issues the next ticket number for a line. Returns null if the line does not exist.
export async function issueTicket(lineId: string): Promise<Ticket | null> {
  return withTransaction(async client => {
    // Lock the line row first. This also checks that the line exists.
    // Every write to a line takes this lock first, so locks are always acquired
    // in the same order and cannot deadlock.
    const line = await client.query('SELECT id FROM lines WHERE id = $1 FOR UPDATE', [lineId]);
    if (line.rowCount === 0) return null;

    const date = serviceDate();

    const counter = await client.query<{ last_number: number }>(
      `INSERT INTO line_counters (line_id, service_date, last_number)
       VALUES ($1, $2, 1)
       ON CONFLICT (line_id, service_date)
       DO UPDATE SET last_number = line_counters.last_number + 1
       RETURNING last_number`,
      [lineId, date]
    );
    const number = counter.rows[0]!.last_number;

    const id = randomUUID();
    await client.query(
      `INSERT INTO tickets (id, line_id, service_date, number, status)
       VALUES ($1, $2, $3, $4, 'waiting')`,
      [id, lineId, date, number]
    );

    // Same transaction: the ticket and the fact "ticket issued" appear together or not at all.
    await recordEvent(client, lineId, 'ticket.issued', {
      ticketId: id,
      lineId,
      serviceDate: date,
      number,
    });

    return { id, lineId, serviceDate: date, number, status: 'waiting' };
  });
}
