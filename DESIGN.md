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
3. Duplicate or out-of-order events: the consumer is idempotent and never moves a ticket backwards.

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