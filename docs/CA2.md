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

## Topic 2 — Redis cache (W41) — *todo*

## Topic 3 — Design optimization (W43) — *todo*

## Topic 4 — Query optimization (W44) — *todo*

## Topic 5 — Transactions (W45) — *todo*
