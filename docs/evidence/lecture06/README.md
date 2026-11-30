# W41 — Redis: caching journey search (evidence)

Cache-aside Redis layer in front of the MongoDB journey search (`CacheLab`).
Scripts in `database/redis/lecture06/`; run the cache with
`dotnet run --project database/redis/lecture06/CacheLab` (TTL configurable via
`CACHE_EXPIRY_SECONDS`).

## 1. Basic Redis

```sh
docker compose up -d mongo redis
docker compose exec -T redis redis-cli PING          # -> PONG
docker compose exec -T redis redis-cli SET stop:LAB06:STOP-NORREPORT "Norreport" EX 20
docker compose exec -T redis redis-cli TTL stop:LAB06:STOP-NORREPORT   # -> 20
# after 20 s: GET -> nil, TTL -> -2
```

## 2. Cache key

The **incomplete** key `search:LAB06:CPH:STOP-NORREPORT:STOP-AIRPORT` ignores the
time window. Caching the morning result under it means the evening search
(18:00–19:00, which returns `[]`) would read the morning result back from the
key — the passenger gets the wrong departures. The key must capture *everything*
that makes two searches different.

The **complete** key includes all five inputs plus a format version:

```
search:LAB06:v2:{city}:{from}:{to}:{startUtc}:{endUtc}
```

- IDs are escaped with `Uri.EscapeDataString` (`Part`), times written in
  round-trippable UTC (`Instant`, format `O`) — so `06:00Z` and `08:00+02:00`
  produce the **same** key, and `A:B / C` vs `A / B:C` do not collide.
- Empty IDs and `end <= start` are rejected before Redis is touched.

| Check | Result |
|---|---|
| morning vs evening | different keys ✅ |
| origin/destination reversed | different keys ✅ |
| `06:00Z` vs `08:00+02:00` | same key ✅ |
| case-sensitivity preserved | ✅ |

## 3. Cache-aside behaviour

`CachedJourneySearch` checks Redis, and only calls MongoDB on a miss or an
invalid/unreadable entry. An **empty result is cached too** (it is a valid
answer). Cache payload:

```json
{ "schemaVersion": 2, "cachedAtUtc": "…", "items": [ … ] }
```

### Test A — repeat (miss → hit)

| Run | Source | MongoDB calls | Elapsed |
|---|---|---|---|
| morning #1 | mongodb | 1 | ~135 ms |
| morning #2 | redis (hit) | 1 | ~9 ms |

### Test B — empty result

Evening search returns `[]`; the second run is a hit and still `[]` (no MongoDB
call).

### Test C — expiry

`EXPIRE <key> 1` → after TTL `-2` the next search is a miss and refetches.

### Test D — invalid cached values

Each of these is reported `invalid`, refetched from MongoDB, and replaced:

- `not-json`
- readable JSON with `schemaVersion: 1` (wrong version)
- readable JSON missing `items`

### Cancellation and staleness

1. Cache the morning search (5-minute TTL) → `trips=[LAB05-T-OK]`.
2. Cancel `LAB05-T-OK` in MongoDB (`updateMany`, `matched 2 / modified 2`).
3. Cached search before expiry → `source=redis, trips=[LAB05-T-OK]` (**stale**).
4. Delete the key (cache invalidation) → `source=mongodb, trips=[]`.

**What the passenger saw:** before deletion they still saw the cancelled trip;
after deletion they saw nothing. If MongoDB had not yet received the
cancellation, even the uncached search would be wrong — the cache only adds a
*further* delay. An in-progress search could also re-write the old result after
the invalidation (the read-cancel-write race), which is why invalidation alone
is not a correctness guarantee.

### Redis down / MongoDB down

| Situation | Behaviour | Observed |
|---|---|---|
| Redis read fails | `cache unavailable`, then MongoDB | elapsed **~5.9 s** — far above the 500 ms `AsyncTimeout`, because the already-connected multiplexer retries/reconnects |
| Redis write fails after MongoDB | result still returned | — |
| MongoDB fails, no usable cache | `search error: …` (a thrown error, **not** `[]`) | `A timeout occurred after 2000ms …` |

### Concurrent requests (cache stampede)

Ten simultaneous requests for the same journey, key freshly deleted:

- first batch → **10** MongoDB calls (all ten miss and race to MongoDB),
- second batch (before expiry) → **0** (all cached).

## 4. Seat counter (atomicity)

`decrement_if_positive.lua` reads, checks and decrements the counter in one
atomic script — no other request can interleave between the read and the write.

```
SET availability:LAB06:TRIP-ONE 1 EX 60
--eval decrement_if_positive.lua availability:LAB06:TRIP-ONE   # -> 0
--eval decrement_if_positive.lua availability:LAB06:TRIP-ONE   # -> -1 (already 0)
GET availability:LAB06:TRIP-ONE                                # -> 0
DEL …  then --eval again                                       # -> availability unknown
```

A key holding only the *route/date* cannot describe two trips on that route — one
may have seats and the other none, so the key must be per **trip**. A missing key
(`nil`) means "unknown", whereas a stored `0` means "confirmed sold out" — the
difference matters for the passenger.

The script only changes a Redis counter safely; it does **not** reserve a seat in
PostgreSQL, create a ticket, or take payment. Reserving a seat in Redis and then
completing the purchase in PostgreSQL are two separate steps that no Lua script
makes atomic across both systems — that is the W45 transaction question.

## 5. What belongs in Redis

| Data | Example key → value | Source DB | Expiry | Updated by / invalidation |
|---|---|---|---|---|
| Search results | `search:v2:CPH:…:06:00:07:00` → `[{tripId,…}]` | MongoDB | 30 min | journey service writes; deleted on cancellation/repricing |
| Trip availability | `availability:{city}:{tripId}` → `7` | PostgreSQL | 8 h | booking; decremented atomically, deleted on schedule change |
| Route info | `route:{city}:{routeId}` → `{name,stops[]}` | PostgreSQL | 24 h | admin/timetable; deleted on route change |
| Stop info | `stop:{city}:{stopId}` → `{name}` | PostgreSQL | 24 h | admin; deleted on rename |

**Chosen journey-search expiry (outside the lab): 30 minutes.** Search results
are read very frequently but change when a trip is cancelled/repriced, so a
short TTL keeps staleness bounded; 30 min is a balance between hit rate and how
long a cancelled departure could linger. Even then a result can be stale until
it expires or is actively invalidated — expiry only bounds, it does not remove,
that window.

Two passengers searching a minute apart **will** share a cache entry — their
keys are identical (same inputs, same UTC instants), which is the point: the
second read is served from memory.
