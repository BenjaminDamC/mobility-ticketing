# Lecture 08 — departure search (evidence)

Fixture: `lab08.trips`, 120,008 rows (120,000 synthetic + 8 boundary cases) across
Sep–Nov 2026. On 23 Oct, R-7 has 38 scheduled departures and R-0 has 991. The
search returns the first 20 (or the full day) ordered by departure time + id.

## What changed

The baseline predicates the day as a non-sargable cast:

```sql
(scheduled_departure_utc at time zone 'UTC')::date = :'query_day'::date
```

The candidate rewrites it as a half-open range on the column itself:

```sql
scheduled_departure_utc >= :'query_day'::timestamptz
and scheduled_departure_utc < :'query_day'::timestamptz + interval '1 day'
```

so an index can satisfy the equality, the range and the ordering. `check` confirms
the candidate returns the identical rows (first 20 and full day) for both routes,
including the midnight / final-microsecond / cancelled boundary cases.

## Measurements (EXPLAIN ANALYZE, BUFFERS — 5 runs each)

| Route | Query | Execution Time (ms) |
|---|---|---|
| R-7 (38/day) | baseline | 16.0–19.9 |
| R-7 | candidate, no index | 14.1–18.3 |
| R-7 | **candidate + index** | **0.21–0.22** |
| R-0 (991/day) | baseline | 38.0–48.6 |
| R-0 | **candidate + index** | **0.24–0.35** |

Index added (`queries/indexes.sql`):

```sql
create index trips_route_departure on lab08.trips (route_id, scheduled_departure_utc);
```

**Recommendation: keep the index.** It turns the search into an index range scan
that walks `(route_id, scheduled_departure_utc)` in order and stops at `LIMIT`,
avoiding both the full scan and the sort — R-0 drops from ~40 ms to ~0.3 ms
(~150×), R-7 from ~16 ms to ~0.2 ms. The rewrite alone helps little (the
predicate becomes indexable, but there is nothing to use it) — the index is what
earns the speedup. The cost is write + storage overhead on `trips` (3.7 MB here),
which is acceptable for a read-heavy departure board.

## Partitioning

`validations_plain` vs `validations_by_month` (partitioned on `validated_utc`):

| Query | plain | monthly |
|---|---|---|
| October event count | Seq Scan full table, ~14.1 ms | Seq Scan `validations_oct` only, ~8.4 ms |
| ticket 100 history (`ticket_id = 100`) | Seq Scan full table, ~9.2 ms | Seq Scan all 3 partitions, ~9.5 ms |

Both return the same counts (40,889 October events; 12 ticket-100 events;
`different_ticket_history_rows = 0`). **Partitioning prunes the date-range query
to one partition** (the monthly count only touches `validations_oct`), but a
lookup on a *non-partition-key* column (`ticket_id`) still has to visit every
partition — so partitioning helps date-scoped reads, not arbitrary lookups, which
would want a `ticket_id` index instead.
