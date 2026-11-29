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

Open the board in a browser, then run these commands in a terminal and watch the board update by itself.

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
