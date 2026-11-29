import amqp from 'amqplib';

const RABBITMQ_URL = process.env.RABBITMQ_URL ?? 'amqp://guest:guest@localhost:5672';

export const EXCHANGE = 'clinic.events';

// Connects to RabbitMQ and makes sure the topic exchange exists.
// A confirm channel makes the broker acknowledge every published message.
export async function connectBroker() {
  const connection = await amqp.connect(RABBITMQ_URL);
  const channel = await connection.createConfirmChannel();
  await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
  return { connection, channel };
}
