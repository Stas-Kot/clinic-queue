import type { LineState } from './projection.js';

const QUEUE_SERVICE_URL = process.env.QUEUE_SERVICE_URL ?? 'http://localhost:3001';

interface SnapshotResponse {
  serviceDate: string;
  lines: Array<{
    id: string;
    name: string;
    lastSeq: number;
    waiting: number[];
    doctors: Array<{ id: string; name: string; serving: number | null }>;
  }>;
}

// Fetches the read-only snapshot from the Queue Service and converts it to board state.
// This is the only place where the Display Service talks to the Queue Service directly.
export async function fetchSnapshot(): Promise<LineState[]> {
  const response = await fetch(`${QUEUE_SERVICE_URL}/snapshot`, {
    signal: AbortSignal.timeout(5000), // never wait forever
  });
  if (!response.ok) {
    throw new Error(`Snapshot request failed with status ${response.status}`);
  }
  const snapshot = (await response.json()) as SnapshotResponse;

  return snapshot.lines.map(line => ({
    id: line.id,
    name: line.name,
    serviceDate: snapshot.serviceDate,
    lastSeq: line.lastSeq,
    waiting: line.waiting,
    doctors: line.doctors,
  }));
}

// Retries with a growing pause until the Queue Service answers.
// Used at startup: the Queue Service may not be ready yet.
export async function fetchSnapshotWithRetry(attempts = 10): Promise<LineState[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchSnapshot();
    } catch (error) {
      if (attempt >= attempts) throw error;
      const pauseMs = Math.min(500 * attempt, 5000);
      console.warn(`Snapshot attempt ${attempt} failed, retrying in ${pauseMs} ms`);
      await new Promise(resolve => setTimeout(resolve, pauseMs));
    }
  }
}
