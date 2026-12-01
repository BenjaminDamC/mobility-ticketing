# Lecture 07 — route overview (evidence)

Implementation status: **Acceptance 38/38 ✅ · Student 4/4 ✅ · Starter 9/9 ✅**
(all run in the Docker test container against `mobility_l07_test`).

## Read strategy: lazy loading vs projection

| Fixture | Strategy | Read commands | Routes materialized | Trips materialized |
|---|---|---|---|---|
| 4 routes / 9 trips | baseline (lazy) | 5 | 4 | 9 |
| 4 routes / 9 trips | **live (projection)** | **1** | **0** | **0** |
| 200 routes / 100,000 trips | baseline (lazy) | 201 | 200 | 100,000 |
| 200 routes / 100,000 trips | **live (projection)** | **1** | **0** | **0** |

The lazy-loading baseline does an N+1: one query for the routes, then one query
per route to load its trips, so the read count grows with the number of routes.
The live board is a single projected query — the Scheduled count and the earliest
departure are scalar subqueries inside one `SELECT` — so it stays at one read and
materializes no `Route`/`Trip` entities no matter how large the fixture is.

Raw logs (the generated SQL + parameters) are in `logs/`.

## What each path does

- **Live board** (`ReadOverviewAsync`) — one read over `routes` + `trips`, returns
  `RouteOverviewDto` rows ordered by route id, with empty routes included.
- **Commands** (`CancelTripAsync`, `RenameRouteAsync`, `BookTripAsync`,
  `PublishSnapshotAsync`) — each runs in a transaction (`DatabaseSession.WriteAsync`)
  with an advisory lock; booking and cancellation lock the trip row (`FOR UPDATE`)
  so they decide on the same authoritative trip state.
- **Published plans** (`PublishSnapshotAsync` / `ReadSnapshotAsync`) — the displayed
  rows, window and publication time are copied into `lab07.snapshots` (a JSON
  document). Reading a plan is one query that materializes no source entities, and
  a later cancellation or rename leaves the published values unchanged.

## Test coverage added (Student)

`StudentTests.cs` adds four cases beyond the supplied acceptance suite:

1. concurrent cancellation is idempotent (one `Cancelled`, rest `AlreadyCancelled`);
2. a request id stays bound to its trip even after cancellation (no silent rebooking);
3. renaming a route to its current name is a successful no-op;
4. a microsecond-precision window round-trips through a snapshot exactly.
