import type amqp from 'amqplib';
import { QUEUE } from './broker.js';
import { applyEvent, decide, type ClinicEvent, type LineState } from './projection.js';
import type { BoardStore } from './redis-store.js';
import { fetchSnapshot } from './snapshot-client.js';

export interface ConsumerHooks {
  // Called after the state of a line changed, so the SSE layer can notify browsers.
  onLineChanged: (line: LineState) => void;
  // Called after a full resync, with the complete board.
  onBoardReplaced: (lines: LineState[]) => void;
}

// A message is valid only if it has the fields the rules need.
function parseEvent(content: Buffer): ClinicEvent | null {
  try {
    const event = JSON.parse(content.toString()) as Partial<ClinicEvent>;
    const valid =
      typeof event.eventId === 'string' &&
      typeof event.lineId === 'string' &&
      typeof event.seq === 'number' &&
      typeof event.type === 'string' &&
      typeof event.data?.serviceDate === 'string' &&
      typeof event.data?.number === 'number';
    return valid ? (event as ClinicEvent) : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function startConsumer(
  channel: amqp.Channel,
  store: BoardStore,
  hooks: ConsumerHooks
): Promise<void> {
  await channel.consume(QUEUE, async message => {
    if (!message) return; // the consumer was cancelled by the broker

    // 1. Validation: a malformed message can never succeed, so it goes to the
    //    dead-letter queue (no requeue) instead of blocking the line forever.
    const event = parseEvent(message.content);
    if (!event) {
      console.error('Invalid event, sending to the dead-letter queue');
      channel.nack(message, false, false);
      return;
    }

    try {
      const state = await store.getLine(event.lineId);
      const decision = decide(state, event);

      if (decision === 'ignore') {
        // Rule 1: already applied. Acknowledging makes duplicates harmless.
        console.log(`Ignoring event ${event.eventId} (seq ${event.seq}): already applied`);
      }else if (decision === 'apply') {
        // Rule 2: the next event in order.
        const next = applyEvent(state!, event);
        await store.saveLine(next);
        hooks.onLineChanged(next);
      } else {
        // Rule 3: an event is missing (or we know nothing yet). Replace the whole
        // board with a fresh snapshot, then acknowledge.
        console.warn(`Gap detected on line ${event.lineId} at seq ${event.seq}: resyncing`);
        const lines = await fetchSnapshot();
        await store.replaceAll(lines);
        hooks.onBoardReplaced(lines);
      }

      channel.ack(message);
    } catch (error) {
      // Temporary failure (Redis or the Queue Service unreachable): put the message
      // back and try again after a short pause. Nothing is lost.
      console.error('Temporary failure, requeueing:', error);
      await sleep(1000);
      channel.nack(message, false, true);
    }
  });
}
