import amqp from 'amqplib';

const RABBITMQ_URL = process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672';

export const EXCHANGE = 'clinic.events';
export const DLX = 'clinic.dlx'; // dead-letter exchange
export const QUEUE = 'display.events';
export const DLQ = 'display.events.dlq';

// Declares everything the Display Service needs and returns a channel.
// Declaring an existing exchange or queue with the same settings is safe.
export async function connectBroker() {
  const connection = await amqp.connect(RABBITMQ_URL);
  const channel = await connection.createChannel();

  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });

  // Dead-letter side: rejected messages end up here instead of being lost.
  await channel.assertExchange(DLX, 'fanout', { durable: true });
  await channel.assertQueue(DLQ, { durable: true });
  await channel.bindQueue(DLQ, DLX, '');

  // Main queue. 'ticket.#' matches keys of any length: ticket.issued.family.
  await channel.assertQueue(QUEUE, { durable: true, deadLetterExchange: DLX });
  await channel.bindQueue(QUEUE, EXCHANGE, 'ticket.#');

  // One unacknowledged message at a time: events are applied strictly in order.
  await channel.prefetch(1);

  return { connection, channel };
}
