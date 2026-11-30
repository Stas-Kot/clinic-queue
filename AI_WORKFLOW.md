# AI Workflow

How I worked with an AI assistant while building this system: what I did myself, where the AI helped, where it was wrong, and how I verified the result. The notes were written step by step while working, and this document is built from them.

## How I worked

While the initial design was drafted with AI assistance, I thoroughly reviewed, understood, and modified it to fit the system's requirements and my own decisions: plain HTML pages for the user interface, Node.js with TypeScript, a Queue Service that owns the data in Postgres, a Display Service with a Redis read model, RabbitMQ between them, and an outbox table. I defined the three edge cases (busy doctor, empty line, duplicate events) and the ticket states. I wrote the database schema myself.

I asked the AI to review the design and explain the parts that were new to me (outbox, sequence numbers, snapshots). I then built the system step by step. After every step I wrote down what I did, what the AI got wrong or what I had to fix, and how I verified the result.

## What I did, step by step

**Design and data model**
- Compared the design against each requirement in the assignment.
- Wrote the schema (lines, doctors, per-day counters, tickets, outbox). The AI suggested computing `service_date` in the clinic time zone and adding a CHECK constraint that links the ticket status to the doctor; I kept both after understanding why they matter.

**Infrastructure**
- `docker-compose.yml` with Postgres, RabbitMQ and Redis, with health checks.

**Queue Service**
- A service with Fastify and the `pg` driver, and a health check that really queries Postgres.
- `POST /tickets` with an atomic per-line daily counter (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`) inside one transaction with the ticket insert. Input is validated with a Fastify schema.
- Every ticket writes a `ticket.issued` row to the `outbox` table in the same transaction, with a per-line sequence number taken from `lines.event_seq`. The line row is locked first (`FOR UPDATE`), so writes to one line are serialized.
- A relay loop reads unpublished outbox rows in order, publishes them to a topic exchange with publisher confirms, and marks them published. Delivery is at-least-once.
- Call next, complete and no-show: a busy doctor gets 409, an empty line returns `empty` with no event, only a `called` ticket can move to a final state and a repeated request gets 409. All of them lock the line row first and write an event in the same transaction.
- `GET /snapshot` returns every line's name, last event number, waiting numbers and who each doctor is serving, read in one REPEATABLE READ, READ ONLY transaction.

**Display Service**
- A second service with its own package, a Redis connection and a health check that really pings Redis.
- The consumer decisions (ignore, apply, resync) and the state transitions are pure functions with unit tests. The board is stored in one Redis hash, one JSON value per line, with the last applied sequence number inside the same value.
- The queue `display.events` is bound with `ticket.#`, with a dead-letter exchange and queue and prefetch 1.
- A snapshot client fetches the Queue Service snapshot at startup with retries and a timeout, and replaces the Redis board with it.

**Pages and running everything**
- A waiting-room page served by the Display Service: it opens `EventSource('/stream')`, keeps a map of lines, re-renders on every message and shows a connection indicator.
- A kiosk page and a doctor page served by the Queue Service. The list of lines comes from `/snapshot`, buttons are disabled while a request runs, and all server text is written with `textContent`. The doctor page shows the server's answers (busy, empty line, success) and refreshes every three seconds.
- A Dockerfile for each service and both services in `docker-compose.yml`, with service names in the environment variables and `depends_on` with health checks.

## Where the AI was wrong, and what I did

- **The AI first suggested using Prisma for the database.** After I wrote the schema in plain SQL we agreed that partial unique indexes and row locks are easier to see and explain in SQL, so we use the `pg` driver instead.
- **The AI first wrote the Queue Service skeleton with Express, but my stack table says Fastify.** It did not ask me which framework I wanted before choosing one. I asked it to switch.
- **A hint about sequence numbers was inaccurate.** The AI's hint suggested `seq` could be reordered without the early lock; in fact the UPDATE on the line row also serializes it. The real benefit is consistent lock ordering.
- **My binding pattern `ticket.*` was wrong, and the AI caught it.** It would not match three-word routing keys, so I changed it to `ticket.#`.
- **The health checks failed inside Docker.** The AI wrote them with `http://localhost`, but inside the Alpine image `localhost` resolves to IPv6 (`::1`) while the services listen on IPv4, so the checks failed and Docker never started the Display Service. I found it by reading the container logs (no `/health` requests arrived), then confirmed it by running `wget` against `localhost` (refused) and `127.0.0.1` (ok) inside the container. I changed the checks to `127.0.0.1`.
- **A false alarm on my side.** After I stopped the containers, the kiosk page did not open. I first suspected the code, but the service was simply not running (and RabbitMQ had not finished starting). I now check with `curl` and `docker compose ps` before changing anything.

## How I verified the result

- **Health checks:** `curl /health` returns ok on the Queue Service and returns 503 when the Postgres container is stopped. On the Display Service it returns ok and returns unavailable while the Redis container is stopped.
- **Tickets:** several tickets per line with curl: numbers are consecutive and restart per line; an unknown line returns 404; an invalid body returns 400; I checked the rows in Postgres.
- **Concurrency:** 20 tickets issued in parallel on one line gave consecutive numbers without gaps or duplicates. The outbox has 20 events for 21 tickets, because one ticket was issued before the outbox existed; the snapshot reads the tables, so this does not matter for the board.
- **The relay:** `pending` went to 0. I bound a temporary queue to the exchange in the management UI, issued a ticket and read the message with the `ticket.issued` event. Events published while no queue was bound were dropped, which confirms why the consumer must bind its queue before loading the snapshot.
- **The queue binding:** in the management UI the queue `display.events` shows the binding `ticket.#` and the dead-letter setting; a ticket issued through the Queue Service appeared as one ready message with routing key `ticket.issued.family` and sequence number 13, which confirms the pattern matches three-word keys.
- **Doctor actions:** curl for each case, a loop that drained a line until it returned `empty` (no new outbox row), and two doctors calling next at the same moment got different numbers.
- **The snapshot:** I compared `lastSeq` with the highest `seq` in the outbox, and checked that the snapshot changed after issuing a ticket and calling next.
- **The consumer rules:** 7 unit tests covering duplicates, gaps, unknown lines, call, complete and immutability.
- **The Display Service startup:** `Board loaded` in the log with the last sequence numbers; `HGETALL board` in Redis shows both lines.
- **The pages:** the waiting-room page updated on its own when I issued tickets and called patients; restarting the service made it show "reconnecting" and then recover with correct data. I took a number for each line on the kiosk page and saw it on the board, and on the doctor page I called next, tried to call again (busy), finished the visit and drained the line until "Nobody is waiting".
- **Running everything:** started with `docker compose up --build`; all five services became healthy; I issued a ticket and saw it on the board page.
