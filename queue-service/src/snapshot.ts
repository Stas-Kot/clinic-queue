import { withReadSnapshot } from './db.js';
import { serviceDate } from './clinic-time.js';

export interface DoctorSnapshot {
  id: string;
  name: string;
  serving: number | null; // number of the ticket being treated, or null if the doctor is free
}

export interface LineSnapshot {
  id: string;
  name: string;
  lastSeq: number; // last event number reflected in this snapshot
  waiting: number[]; // waiting ticket numbers, in order
  doctors: DoctorSnapshot[];
}

export interface Snapshot {
  serviceDate: string;
  lines: LineSnapshot[];
}

// Builds the state of every line for today. All queries run in one
// read-only snapshot transaction, so the event numbers and the tickets
// describe the same instant.
export async function buildSnapshot(): Promise<Snapshot> {
  const date = serviceDate();

  return withReadSnapshot(async client => {
    const lines = await client.query<{ id: string; name: string; event_seq: string }>(
      'SELECT id, name, event_seq FROM lines ORDER BY id'
    );

    const waiting = await client.query<{ line_id: string; number: number }>(
      `SELECT line_id, number FROM tickets
       WHERE service_date = $1 AND status = 'waiting'
       ORDER BY line_id, number`,
      [date]
    );

    const doctors = await client.query<{
      id: string;
      name: string;
      line_id: string;
      number: number | null;
    }>(
      `SELECT d.id, d.name, d.line_id, t.number
       FROM doctors d
       LEFT JOIN tickets t ON t.doctor_id = d.id AND t.status = 'called'
       ORDER BY d.id`
    );

    return {
      serviceDate: date,
      lines: lines.rows.map(line => ({
        id: line.id,
        name: line.name,
        lastSeq: Number(line.event_seq), // pg returns bigint as a string
        waiting: waiting.rows.filter(t => t.line_id === line.id).map(t => t.number),
        doctors: doctors.rows
          .filter(d => d.line_id === line.id)
          .map(d => ({ id: d.id, name: d.name, serving: d.number })),
      })),
    };
  });
}
