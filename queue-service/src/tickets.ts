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

export interface CalledTicket {
  id: string;
  lineId: string;
  serviceDate: string;
  number: number;
  status: 'called';
  doctorId: string;
}

// A discriminated union: each outcome has its own shape, and TypeScript
// forces the caller to handle every case.
export type CallNextResult =
  | { outcome: 'called'; ticket: CalledTicket }
  | { outcome: 'empty' }
  | { outcome: 'busy'; currentNumber: number }
  | { outcome: 'unknown_doctor' };

export async function callNext(doctorId: string): Promise<CallNextResult> {
  return withTransaction(async client => {
    const doctor = await client.query<{ line_id: string }>(
      'SELECT line_id FROM doctors WHERE id = $1',
      [doctorId]
    );
    if (doctor.rowCount === 0) return { outcome: 'unknown_doctor' };
    const lineId = doctor.rows[0]!.line_id;

    // Same first step as issuing a ticket: every write to a line starts by locking it.
    await client.query('SELECT id FROM lines WHERE id = $1 FOR UPDATE', [lineId]);

    // Edge case 1: the doctor is already treating someone.
    const active = await client.query<{ number: number }>(
      `SELECT number FROM tickets WHERE doctor_id = $1 AND status = 'called'`,
      [doctorId]
    );
    if (active.rowCount && active.rowCount > 0) {
      return { outcome: 'busy', currentNumber: active.rows[0]!.number };
    }

    // Edge case 2: nobody is waiting. No change, no event.
    const date = serviceDate();
    const next = await client.query<{ id: string; number: number }>(
      `SELECT id, number FROM tickets
       WHERE line_id = $1 AND service_date = $2 AND status = 'waiting'
       ORDER BY number
       LIMIT 1`,
      [lineId, date]
    );
    if (next.rowCount === 0) return { outcome: 'empty' };
    const { id, number } = next.rows[0]!;

    await client.query(
      `UPDATE tickets
       SET status = 'called', doctor_id = $2, called_at = now()
       WHERE id = $1`,
      [id, doctorId]
    );

    await recordEvent(client, lineId, 'ticket.called', {
      ticketId: id,
      lineId,
      serviceDate: date,
      number,
      doctorId,
    });

    return {
      outcome: 'called',
      ticket: { id, lineId, serviceDate: date, number, status: 'called', doctorId },
    };
  });
}

export interface FinishedTicket {
  id: string;
  lineId: string;
  serviceDate: string;
  number: number;
  status: 'completed' | 'skipped';
  doctorId: string;
}

export type FinishResult =
  | { outcome: 'finished'; ticket: FinishedTicket }
  | { outcome: 'nothing_active' }
  | { outcome: 'unknown_doctor' };

// Moves the doctor's called ticket to a final state: 'completed' or 'skipped' (no-show).
export async function finishCurrent(
  doctorId: string,
  newStatus: 'completed' | 'skipped'
): Promise<FinishResult> {
  return withTransaction(async client => {
    const doctor = await client.query<{ line_id: string }>(
      'SELECT line_id FROM doctors WHERE id = $1',
      [doctorId]
    );
    if (doctor.rowCount === 0) return { outcome: 'unknown_doctor' };
    const lineId = doctor.rows[0]!.line_id;

    // Same first step as every other write to a line.
    await client.query('SELECT id FROM lines WHERE id = $1 FOR UPDATE', [lineId]);

    // Only a ticket in 'called' may move to a final state. A repeated request
    // (double click) finds nothing and is rejected instead of changing anything.
    const active = await client.query<{ id: string; number: number; service_date: string }>(
      `SELECT id, number, service_date::text AS service_date
       FROM tickets
       WHERE doctor_id = $1 AND status = 'called'`,
      [doctorId]
    );
    if (active.rowCount === 0) return { outcome: 'nothing_active' };
    const { id, number, service_date: date } = active.rows[0]!;

    await client.query(`UPDATE tickets SET status = $2, finished_at = now() WHERE id = $1`, [
      id,
      newStatus,
    ]);

    await recordEvent(client, lineId, `ticket.${newStatus}`, {
      ticketId: id,
      lineId,
      serviceDate: date,
      number,
      doctorId,
    });

    return {
      outcome: 'finished',
      ticket: { id, lineId, serviceDate: date, number, status: newStatus, doctorId },
    };
  });
}