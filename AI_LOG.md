# AI Workflow Log

Short notes written while working, used later for the final write-up.

## Format
- **What I asked / did:**
- **What the AI got wrong or I had to fix:**
- **How I verified the result:**

## Entries

### 1. Architecture 
- **What I did:** I chose the stack and drew the architecture myself: React + Vite, Node.js with TypeScript, a Queue Service that owns the data in Postgres, a Display Service with a Redis read model, RabbitMQ between them, and an outbox table. I defined the three edge cases (busy doctor, empty line, duplicate events) and the ticket states. I asked the AI to review the design and explain the parts that were new to me (outbox, sequence numbers, snapshots).
- **What the AI got wrong or I had to fix:** the AI first suggested using Prisma for the database. After I wrote the schema in plain SQL we agreed that partial unique indexes and row locks are easier to see and explain in SQL, so we use the `pg` driver instead.
- **How I verified:** I compared the design against each requirement in the assignment.

### 2. Data model 
- **What I did:** I wrote the schema (lines, doctors, per-day counters, tickets, outbox). The AI suggested computing `service_date` in the clinic timezone and adding a CHECK constraint that links the ticket status to the doctor.
- **What the AI got wrong or I had to fix:** nothing wrong so far; I decided myself to keep the suggestions after understanding why they matter.
- **How I verified:** I started Postgres in Docker with the schema as an init script, checked that the three containers are healthy and that the seed doctors were inserted.

### 3. Infrastructure 
- **What I did:** `docker-compose.yml` with Postgres, RabbitMQ and Redis, with health checks.
- **What the AI got wrong or I had to fix:** (add here anything that goes wrong)
- **How I verified:** `docker compose ps` shows all three services as healthy; a query against the `doctors` table returns the seed data.

### 4. Queue Service skeleton
- **What I did:** created the service with Fastify and the `pg` driver, and a health check that really queries Postgres.
- **What the AI got wrong or I had to fix:** the AI first wrote the skeleton with Express; my stack table says Fastify, so I asked to switch. It did not ask me which framework I wanted before choosing one.
- **How I verified:** `curl /health` returns ok, and returns 503 when the Postgres container is stopped.

### 5. Issuing tickets
- **What I did:** `POST /tickets` with an atomic per-line daily counter (`INSERT ... ON CONFLICT DO UPDATE ... RETURNING`) inside one transaction with the ticket insert. Input is validated with a Fastify schema.
- **How I verified:** issued several tickets per line with curl: numbers are consecutive and restart per line; an unknown line returns 404; an invalid body returns 400; checked the rows in Postgres.

### 6. Outbox
- **What I did:** every ticket now writes a `ticket.issued` row to the `outbox` table in the same transaction, with a per-line sequence number taken from `lines.event_seq`. The line row is locked first (`FOR UPDATE`), so writes to one line are serialized.
- **How I verified:** issued 20 tickets in parallel on one line and checked that ticket numbers are consecutive without gaps or duplicates. The outbox has 20 events for 21 tickets, because one ticket was issued before the outbox existed; the snapshot reads the tables, so this does not matter for the board.

### 7. Outbox relay
- **What I did:** a relay loop reads unpublished outbox rows in order, publishes them to a topic exchange with publisher confirms, and marks them published. Delivery is at-least-once.
- **What the AI got wrong or I had to fix:** The AI's hint suggested seq could be reordered without the early lock; in fact the UPDATE on the line row also serializes it. The real benefit is consistent lock ordering.
- **How I verified:** `pending` went to 0; I bound a temporary queue to the exchange in the management UI, issued a ticket and read the message with the `ticket.issued` event. Events published while no queue was bound were dropped, which confirms why the consumer must bind its queue before loading the snapshot.

### 8. Call next, complete and no-show
- **What I did:** call-next (busy doctor gets 409, empty line returns `empty`, no event), complete and no-show (only a `called` ticket can move to a final state, a repeated request gets 409). All of them lock the line row first and write an event in the same transaction.
- **How I verified:** curl for each case, a loop that drained a line until it returned `empty` (no new outbox row), and two doctors calling next at the same moment got different numbers.

### 9. Snapshot
- **What I did:** `GET /snapshot` returns every line's name, last event number, waiting numbers and who each doctor is serving, read in one REPEATABLE READ, READ ONLY transaction.
- **How I verified:** compared `lastSeq` with the highest `seq` in the outbox; issued a ticket and called next, and checked that the snapshot changed accordingly.

### 10. Display Service skeleton
- **What I did:** a second service with its own package, a Redis connection and a health check that really pings Redis.
- **How I verified:** `/health` returns ok and returns unavailable while the Redis container is stopped.

### 11. Projection rules and Redis store
- **What I did:** the consumer decisions (ignore / apply / resync) and the state transitions are pure functions, with unit tests; the board is stored in one Redis hash, one JSON value per line, with the last applied sequence number inside the same value.
- **How I verified:** 7 unit tests covering duplicates, gaps, unknown lines, call, complete and immutability.

### 12. Display Service broker setup
- **What I did:** declared the queue `display.events` bound with `ticket.#`, a dead-letter exchange and queue, and prefetch 1.
- **What the AI got wrong or I had to fix:** the binding pattern `ticket.*` in my plan would not match three-word routing keys; the AI caught it and I changed it to `ticket.#`.
- **How I verified:** in the management UI the queue `display.events` shows the binding `ticket.#` and the dead-letter setting; a ticket issued through the Queue Service appeared as one ready message with routing key `ticket.issued.family` and sequence number 13, which confirms the binding pattern matches three-word keys.

### 13. Snapshot client
- **What I did:** the Display Service fetches the Queue Service snapshot at startup with retries and a timeout, and replaces the Redis board with it.
- **How I verified:** `Board loaded` in the log with the last sequence numbers; `HGETALL board` in Redis shows both lines.

### 16. Waiting-room page
- **What I did:** a plain HTML page served by the Display Service; it opens `EventSource('/stream')`, keeps a map of lines and re-renders on every message, and shows a connection indicator.
- **How I verified:** the page updated on its own when I issued tickets and called patients; restarting the service made it show "reconnecting" and then recover with correct data.

- **What the AI got wrong or I had to fix:** the AI wrote the health checks with `http://localhost`, but inside the Alpine image `localhost` resolves to IPv6 (`::1`) while the services listen on IPv4, so the checks failed and Docker never started the Display Service. I found it by reading the container logs (no `/health` requests arrived), then confirmed it by running `wget` against `localhost` (refused) and `127.0.0.1` (ok) inside the container. I changed the checks to `127.0.0.1`.

### 17. One-command start
- **What I did:** a Dockerfile for each service and both services in `docker-compose.yml`, with service names in the environment variables and `depends_on` with health checks.
- **How I verified:** started with `docker compose up --build`; all five services became healthy; issued a ticket and saw it on the board page.

### 18. Kiosk page
- **What I did:** a plain HTML page served by the Queue Service. The list of lines comes from `/snapshot`, the button is disabled while the request runs, and all server text is written with `textContent`.
- **What the AI got wrong or I had to fix:** I stopped the containers and then the page did not open; I first suspected the code, but the service was simply not running (and RabbitMQ had not finished starting). I checked with `curl` and `docker compose ps` before changing anything.
- **How I verified:** opened the page, took a number for each line, and saw it appear on the waiting-room board.

### 19. Doctor page
- **What I did:** a plain HTML page served by the Queue Service. It has a doctor selector and three buttons. All buttons are disabled while a request runs, the server's answers (busy, empty line, success) are shown as text, and the state refreshes every three seconds.
- **How I verified:** called next, tried to call again (busy), finished the visit, drained the line until "Nobody is waiting", and watched the board update by itself.