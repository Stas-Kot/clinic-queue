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