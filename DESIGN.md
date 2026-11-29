# Design notes

## Ticket states

waiting --call-next--> called --complete--> completed
                          \------no-show--> skipped

- A doctor can have at most one ticket in `called` at a time.
- `completed` and `skipped` are final states.
- A no-show ticket is removed from the line (`skipped`); a late patient would need a new ticket.

## Edge cases
1. Doctor is already busy and presses "call next": rejected until the current ticket is completed or marked as no-show.
2. The line is empty: a clear "empty" response, no call is created and no event is published.
3. Duplicate or out-of-order events: the consumer is idempotent and never moves a ticket backwards. See "Consumer rules".

## Stack

| Choice | Reason | Alternative considered |
|---|---|---|
| TypeScript on Node.js (current LTS), Fastify | Small, typed, fast to read in a walkthrough | Any language I know better |
| Postgres | Transactions and row locks give correct concurrency with little code | SQLite: weaker concurrent writes |
| RabbitMQ (topic exchange) | Routing, acknowledgements, dead-lettering and a management UI out of the box; one container | Kafka: built for high-volume replayable logs, heavier to run, not needed for a clinic |
| Redis | Fast shared read model for the board; survives a Display Service restart | In-process memory: lost on restart, cannot be shared between instances |
| Server-Sent Events | The board only receives; SSE is plain HTTP and browsers reconnect automatically | WebSocket: two-way, more code, nothing gained here |
| Plain SQL with the `pg` driver | The locking is the interesting part and should be visible | An ORM: hides the statements I will be asked about |
| Docker Compose | One command, nothing else to install | Local installs: slower for the reviewer |

All of it is free and open source, and runs entirely on localhost.

## Decisions
- Plain SQL with `pg` instead of an ORM: partial unique indexes and `SELECT ... FOR UPDATE SKIP LOCKED` are central to correctness.
- Plain HTML pages (kiosk, doctor, board) with a small script instead of React: less tooling, `EventSource` handles SSE natively, and the focus of this task is the services, events and edge cases.

## Numbering and time zone
- Ticket numbers restart at 1 each day, per line.
- "Today" is computed in the clinic's time zone (`CLINIC_TZ`, default `Asia/Jerusalem`), not in the server's. A server in UTC would otherwise assign tickets after midnight to the wrong day.
- Tickets from previous days are never deleted; they simply stop appearing, because the line and the board only look at today's date.

## Events and delivery

- **Transactional outbox.** A state change and its event are written in the same database transaction (`tickets` and `outbox`), so an event can never be lost or invented.
- **Relay.** A loop in the Queue Service publishes unpublished outbox rows to the `clinic.events` topic exchange, in order, and waits for the broker's confirmation. It marks a row as published only after the confirmation: a crash in between causes a duplicate message, which consumers discard by sequence number. Marking before publishing could lose an event.
- **Delivery guarantee.** At-least-once. Duplicates are expected and harmless.
- **Sequence numbers.** Every event carries a per-line number (`seq`), assigned in the same transaction as the change. Every write to a line starts by locking the line row, so numbers are consecutive and written in order.

### Consumer rules
For an event with number `seq` on a line whose last applied number is `last`:

1. `seq <= last`: already applied. Ignore and acknowledge (this makes duplicates harmless).
2. `seq == last + 1`: apply and acknowledge.
3. `seq > last + 1`: an event is missing. Resync from the snapshot, then acknowledge.

### Snapshot and resync
`GET /snapshot` on the Queue Service returns, for every line, its name, the last event number, the waiting numbers and who is being served. It reads everything in one `REPEATABLE READ, READ ONLY` transaction, so the event number and the tickets describe the same instant. The snapshot is built from the tables, so it is also correct for tickets that predate the event log.

The Display Service resyncs (replaces its Redis state with the snapshot) at startup and when rule 3 fires. Startup order matters:

1. Connect to RabbitMQ, declare the queue and its binding.
2. Fetch the snapshot and load Redis.
3. Start consuming.

Declaring the queue first means no event can fall between the snapshot and the queue: a topic exchange drops messages when no queue is bound (observed while testing the relay). Events older than the snapshot arrive afterwards and are dropped by rule 1.


4. A ticket left in `called` from a previous day (the doctor left without finishing): the "one called ticket per doctor" index would block that doctor today. Not handled yet; a possible fix is to mark stale `called` tickets as `skipped` at the start of `call-next`.