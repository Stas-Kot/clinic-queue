# Clinic Queue System

An event-driven queue system for a medical clinic. Patients take a number for a service line, doctors call the next patient, finish or mark a no-show, and a waiting-room board shows the live state of every line.

Two services communicate only through RabbitMQ events:

- **Queue Service** owns the data (Postgres): it issues tickets and handles the doctors' actions.
- **Display Service** has no data of its own: it consumes events, keeps a read model in Redis and pushes it to the waiting-room board over Server-Sent Events.

Design, edge cases and the reasoning behind every choice are in [DESIGN.md](DESIGN.md).

## Run it

Requirements: Docker with Docker Compose. Nothing else needs to be installed.

```bash
docker compose up --build
```

The first start takes a few minutes (images are built and downloaded). When all five containers are healthy (`docker compose ps`), the system is ready.

| What | Address |
|---|---|
| Waiting-room board | http://localhost:3002/board.html |
| Queue Service API | http://localhost:3001 |
| RabbitMQ management UI | http://localhost:15672 (user `guest`, password `guest`) |

The database is created and seeded automatically on the first start. Seed data: lines `family` and `lab`; doctors `dr-cohen` and `dr-levi` (line `family`) and `dr-amar` (line `lab`).

To stop everything: `docker compose down`. To also wipe the data and start from a clean state: `docker compose down -v`.

## Try it

Three plain HTML pages cover the whole scenario:

| Page | Address |
|---|---|
| Kiosk: a patient takes a number | http://localhost:3001/kiosk.html |
| Doctor: call next, finish, no-show | http://localhost:3001/doctor.html |
| Waiting-room board (live) | http://localhost:3002/board.html |

The same actions are available from the command line:

```bash
# A patient takes a number
curl -X POST http://localhost:3001/tickets \
  -H "Content-Type: application/json" -d '{"lineId":"family"}'

# A doctor calls the next patient
curl -X POST http://localhost:3001/doctors/dr-cohen/call-next

# The doctor finishes the visit (or marks a no-show)
curl -X POST http://localhost:3001/doctors/dr-cohen/complete
curl -X POST http://localhost:3001/doctors/dr-cohen/no-show
```

Calling next while the doctor is busy returns `409`; calling next on an empty line returns `{"status":"empty"}`.

## Tests

The Display Service decision rules (duplicates, gaps, state changes) are unit tested. Node.js 20 or newer is required:

```bash
cd display-service
npm install
npm test
```

## How it works

```
Kiosk / Doctor pages            Waiting-room board
        |  REST                         ^  SSE (live)
        v                               |
 +------------------+            +--------------------+
 |  Queue Service   |            |  Display Service   |
 | (owns the truth) |            | (read model only)  |
 +--------+---------+            +----+----------+----+
          |                           ^          |
 one transaction:                     |          v
 state + outbox row          consume events   +-------+
          v                           |        | Redis |
    +-----------+   relay    +--------------+  +-------+
    | Postgres  | ---------> |   RabbitMQ   |
    +-----------+  publish   | clinic.events|
                             +--------------+
```

- **Commands are REST, events are messages.** A patient needs a number in the response right away, and a command can be refused (a busy doctor). An event is a fact that already happened (`ticket.issued`, `ticket.called`, `ticket.completed`, `ticket.skipped`).
- **Transactional outbox.** A state change and its event are written in one database transaction. A relay publishes the outbox rows to RabbitMQ and marks them as published only after the broker confirms them, so an event is never lost. Delivery is at-least-once: a crash at the wrong moment can cause a duplicate, which the consumer discards.
- **Sequence numbers.** Every event carries a per-line sequence number. The Display Service applies an event only if it is the next one; an older one is ignored (duplicate), and a gap triggers a resync from a read-only snapshot of the Queue Service.
- **The Display Service never writes to Postgres.** Its Redis cache can be wiped at any time and is rebuilt from the snapshot.

The full reasoning, the ticket state machine and the stack choices are in [DESIGN.md](DESIGN.md).

## Edge cases

| Case | What happens | How it is enforced |
|---|---|---|
| A busy doctor presses "call next" | `409`, the current ticket must be finished first | Check in the code, plus a partial unique index: one `called` ticket per doctor |
| The line is empty | `{"status":"empty"}`, no ticket changes, no event | The code returns before any write |
| Two doctors call next at the same moment | They get different patients | Every write to a line starts by locking the line row |
| A doctor presses "finish" twice | The second request gets `409`, nothing changes | Only a ticket in `called` can move to a final state |
| A duplicate or old event arrives | It is acknowledged and ignored | Sequence rule `seq <= last` (unit tested) |
| An event is missing | The board is rebuilt from the snapshot | Sequence rule `seq > last + 1` (unit tested) |
| A malformed message arrives | It goes to the dead-letter queue `display.events.dlq` | Validation in the consumer, `nack` without requeue |
| Redis or the Queue Service is temporarily down | The message is requeued and retried | `nack` with requeue |
| The Display Service starts before the Queue Service | It retries the snapshot with a growing pause | Retry in the snapshot client, plus health-check `depends_on` |
| The browser loses its connection | The page shows "reconnecting" and recovers by itself | `EventSource` reconnects; the server sends the full board on every connection |

## Known limitations

- There is no authentication: anyone on the network can act as any doctor. A real system would identify doctors and protect the kiosk and doctor endpoints.
- A patient marked as a no-show (`skipped`) cannot return to the line; a new ticket is needed.
- A ticket left in `called` from a previous day (a doctor left without finishing) would block that doctor the next day. A possible fix is to mark stale tickets as `skipped` at the start of "call next". Not handled.
- Temporary failures in the Display Service are retried without a limit; a retry counter with a final move to the dead-letter queue would be the next step.
- One Display Service consumer with prefetch 1 keeps events in order; several consumers would need per-line ordering.
- Only the Display Service decision rules have automated tests. The rest was verified manually (curl, parallel requests, the RabbitMQ management UI); integration tests would be the next step.
- Tickets issued before the outbox existed have no event; the snapshot is built from the tables, so the board is still correct.
- The services open their RabbitMQ connection once, at startup, and do not reconnect if the broker restarts; after restarting RabbitMQ, restart the services too (`docker compose restart queue-service display-service`). A reconnect loop with a growing pause would be the next step.