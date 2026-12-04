# Compulsory Assignment #2 — MobilityTicketing

Brings together the weekly labs from W40–W45: NoSQL, key-value stores, design
optimization, query optimization and transactions. PostgreSQL stays the source
of truth; MongoDB (W40) and Redis (W41) add purpose-built read/cache models on
top.

## Setup & reset

- **PostgreSQL 14** (local, as in CA#1): `psql -d <db> -f 00_reset.sql`, then
  `01_schema.sql`, `02_seed.sql` (see README).
- **MongoDB + Redis** (Docker): `docker compose up -d` (see `compose.yaml`).

MongoDB scripts live in `database/mongodb/lecture05/` and are run with:

```sh
docker compose exec -T mongo mongosh --quiet --file /scripts/lecture05/<script>.js
```

`reset.js` reloads the fixture (`setup.js`).

---

## Topic 1 — NoSQL: MongoDB journey search (W40)

**What it does:** a search-only MongoDB read model for direct departures between
two stops in a time window. PostgreSQL remains the source of truth; MongoDB
holds a pre-shaped copy built for the read.

**Files (`database/mongodb/lecture05/`):**

| File | What it shows |
|---|---|
| `setup.js` | fixture: 6 journey documents (`journey_search`) + the JSON-schema validator |
| `reset.js` | reloads the fixture |
| `validation.js` | two invalid writes rejected with error 121 (string date, negative seats) |
| `search.js` | the journey search (`$unwind` + filter) + all test cases |
| `search_bug.js` | the "looks right but isn't" array query: separate conditions vs `$elemMatch` |
| `updates.js` | cancelling/moving/repricing duplicated data + repairing inconsistency |
| `growth.js` | document size at 100 vs 1000 embedded departures |
| `alternative.js` | one-document-per-trip model (`journey_search_by_trip`) + comparison |

### Design decisions

**1. The document boundary — embed departures per route/stop-pair/day.**
Each `journey_search` document is one `(city, route, from, to, serviceDate)` with
its departures embedded in an array. Journey search is read-heavy and always
reads the departures together with the route and price, so a single `find()`
answers the whole search. The cost is duplication: `LAB05-T-OK` is embedded in
two documents (searchable from two destinations), so a change must reach every
copy (`updates.js` shows `updateMany` + array filter doing exactly that, and what
happens when only one copy is updated).

**2. The array-query trap.** Filtering `departures.status` and
`departures.departureUtc` as two *separate* conditions matches a document when
*one* departure satisfies the status and a *different* departure satisfies the
time. `search_bug.js` reproduces this (document B leaks in) and fixes it with
`$elemMatch` (or `$unwind` + a second `$match`), so both conditions must hold for
the same departure.

**3. Growth is bounded by the day.** `growth.js` measures ~123 bytes per
departure (12 KB for 100, 123 KB for 1000). The document is already split by
`serviceDate`, which caps growth to one day's departures — the natural bound for
this model.

### Decision for the week

Continue with the **embedded** model: it matches the read pattern (search reads
departures + route + price together), and the rarer write cost of reaching every
copy is acceptable and handled by a single `updateMany` with an array filter.

### How to verify

Run `setup.js`, then `search.js` (expect `LAB05-T-OK` 06:20→06:40, 36.00 DKK, 10
seats, all cases PASS), `validation.js` (two code-121 rejections), `search_bug.js`
(B in broken, absent in fixed), `updates.js`, `growth.js`, `alternative.js`.

---

## Topic 2 — Redis key-value cache (W41)

**What it does:** a cache-aside Redis layer (`database/redis/lecture06/CacheLab/`)
in front of the MongoDB journey search. A `CachedJourneySearch` checks Redis
first and only hits MongoDB on a miss or an invalid entry; empty results are
cached too.

**Files:**

| File | What it shows |
|---|---|
| `CacheLab/CachedJourneySearch.cs` | cache-aside wrapper: key building, hit/miss/invalid, 20s TTL, failure handling |
| `CacheLab/MongoJourneySearch.cs` | the uncached MongoDB search (call counter + delay hook) |
| `CacheLab/Program.cs` | key-function checks + repeat/empty/concurrency demo |
| `decrement_if_positive.lua` | atomic seat-counter (check + decrement in one script) |
| `docs/evidence/lecture06/README.md` | full test observations + "what belongs in Redis" |

**Key decisions:**
1. **The key captures all five inputs + a version** (`search:LAB06:v2:city:from:to:start:end`,
   UTC instants, escaped IDs). An incomplete key (route-pair only) would serve one
   time window's result to another — the "wrong key" failure.
2. **Cache-aside with TTL, not a write-through cache.** The app checks Redis,
   falls back to MongoDB, and stores the JSON with a TTL; an empty result is a
   valid cache entry. `docs/evidence/lecture06/README.md` records the
   miss→hit, empty-result, expiry, invalid-value, cancellation/staleness,
   Redis-down and cache-stampede observations.

## Topic 3 — Database design optimization (W43)

**What it does:** a .NET 8 / EF Core app (`src/MobilityTicketing.Lecture07/`)
implementing a live route board, saved dispatch plans and booking commands —
CQRS, deliberate loading/projection, and the current-vs-preserved split.

- **Live board** (`ReadOverviewAsync`) — one projected query (count + earliest
  Scheduled departure as scalar subqueries); 1 read / 0 entities at any size.
- **Commands** — cancel / rename / book / publish, each in a transaction with an
  advisory lock; booking and cancellation lock the trip row (`FOR UPDATE`).
- **Published plans** — `lab07.snapshots` (`database/postgres/lecture07/03-read-model.sql`)
  stores the displayed rows + window + time as JSON, so later changes don't rewrite
  a published plan.

Tests: **Acceptance 38/38 · Student 4/4 · Starter 9/9**. Measurements + design in
`docs/design.md` and `docs/evidence/lecture07/README.md`.

## Topic 4 — Query optimization (W44)

**What it does:** optimizes the departure search in `lab08.trips`
(`database/postgres/lecture08/`). The baseline's day predicate
`(scheduled_departure_utc AT TIME ZONE 'UTC')::date = …` is non-sargable; the
candidate rewrites it as a half-open range, and a composite index
`(route_id, scheduled_departure_utc)` makes the query an index range scan that
stops at `LIMIT`.

Measured (5 runs each): R-0 drops **~40 ms → ~0.3 ms (~150×)**, R-7
**~16 ms → ~0.2 ms**. `check` passes (identical rows incl. boundary cases).
Partitioning (monthly `validations_by_month`) prunes date-range reads to one
partition but not `ticket_id` lookups. Full write-up: `docs/evidence/lecture08.md`.

## Topic 5 — Transactions (W45)

**What it does:** the `lab09.book` function (`database/postgres/lecture09/`) books
a seat atomically — `FOR UPDATE` lock on the trip row, seat-increment + booking
insert in one transaction, idempotent replays, and clean rejections. Concurrency
evidence in `demo-concurrency.sh` (safe) and `demo-unsafe.sh` (the oversell it
prevents). Full write-up: `docs/evidence/lecture09.md`.

---

## Review guide

### Links to evidence

| Topic | Evidence |
|---|---|
| 1. NoSQL | inline in this file (§Topic 1) — `search.js` / `validation.js` / `search_bug.js` output |
| 2. Key-value store | `docs/evidence/lecture06/README.md` |
| 3. Design optimization | `docs/design.md`, `docs/evidence/lecture07/README.md` |
| 4. Query optimization | `docs/evidence/lecture08.md` |
| 5. Transactions | `docs/evidence/lecture09.md` |

Per-topic run/verify commands are in each section above and in the evidence files.

### Two decisions worth discussing

**1. Different consistency models for different reads.** The live route board
(Topic 3) reads PostgreSQL directly and is always current — it must reflect a
cancellation the instant it happens. Journey search (Topics 1–2) reads a
MongoDB/Redis copy that can lag PostgreSQL by design (a TTL, a cache entry). The
cancellation/staleness test in `docs/evidence/lecture06/README.md` shows the
cache serving a cancelled journey until its entry expires or is explicitly
invalidated — a deliberate trade (fast, read-heavy search) rather than a bug,
but it means "is this trip still bookable" must always be re-checked against
PostgreSQL at booking time, never trusted from the cache. The alternative —
making the cache strongly consistent — would mean writing through it on every
PostgreSQL change, which defeats the purpose of caching a slow search.

**2. The last-seat lock is per-trip, not per-database.** `lab09.book`
(Topic 5) takes `SELECT ... FOR UPDATE` on a single trip row, so only requests
for *that* trip serialise; booking different trips never blocks each other.
This is narrower (and faster) than locking the whole `trips` table, but it only
works because every write path for seat counts goes through `book` — a direct
`UPDATE lab09.trips SET reserved_seats = ...` from anywhere else would bypass
the lock and reintroduce the oversell `demo-unsafe.sh` demonstrates. The
alternative (`SERIALIZABLE` isolation on the whole transaction) would catch
that bypass too, but at the cost of retrying on every conflict instead of
blocking briefly.

### One limitation

CA#1's own limitation note (`README.md`, "One limitation") flagged that the
capacity trigger was not race-safe: "two purchases at the same instant can both
read '40 seats, 50 capacity' and both pass before either commits." Topic 5
fixes exactly this for the single-seat case (`demo-concurrency.sh` proves the
race is now closed), but the fix lives in a *new* function (`lab09.book`), not
in the original CA#1 trigger. The original trigger-based capacity check in
`04_integrity.sql` is unchanged and still has the race — it is a backstop, not
the booking path. If a different code path ever calls `INSERT INTO bookings`
directly (bypassing `lab09.book`), the trigger alone would not stop two
concurrent purchases at the limit. Fixing it properly means moving the capacity
check into the trigger itself with `FOR UPDATE`, or making `lab09.book` the only
write path to `bookings`.
