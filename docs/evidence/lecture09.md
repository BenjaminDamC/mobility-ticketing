# Lecture 09 — transactions (evidence)

The `lab09.book` function (`sql/book.sql`) books a seat atomically. It runs in the
caller's transaction and never commits on its own.

**Single-session checks: passed** (`run.sh check`) — success, idempotent replay
(even after cancellation), rejections (full / request-id conflict / cancelled /
missing trip), and rollback-on-failure all behave as required.

## How the invariant is protected

`book` locks the trip row with `FOR UPDATE` before reading `reserved_seats` and
`capacity`. Competing requests for the same trip therefore serialise: the second
waits until the first commits, then reads the updated seat count and is rejected.
The seat increment + booking insert happen together in the caller's transaction,
so a later failure rolls back both.

## Safe result (two concurrent requests for the last seat)

`demo-concurrency.sh` — T-LAST has capacity 1:

```
session A: SELECT lab09.book('demo-A','passenger-A','T-LAST')  -> booking id 1
session B: SELECT lab09.book('demo-B','passenger-B','T-LAST')  -> ERROR: trip T-LAST is full
```

Final state: `reserved_seats = 1`, `booking_count = 1`, `counts_agree = t`.

## Unsafe contrast (read-then-write without a lock)

`demo-unsafe.sh` — the same scenario with a plain read, then `reserved_seats =
seen + 1` with no recheck:

```
session 1: Observed reserved_seats=0; can_book=t
session 2: Observed reserved_seats=0; can_book=t   (both read the same stale value)
```

Final state: `reserved_seats = 1` but `booking_count = 2`, `counts_agree = f` —
two bookings for a one-seat trip. The `FOR UPDATE` lock + recheck in `book` is
exactly what prevents this.
