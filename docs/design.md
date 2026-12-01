# Design decision

**Command/query split.** Reads and writes use different paths. The live board
(`ReadOverviewAsync`) is a single projected query over `routes` + `trips`
(count + earliest `Scheduled` departure pushed into scalar subqueries) — no
`Route`/`Trip` entities are materialized. Writes (`cancel`, `rename`, `book`,
`publish`) go through `DatabaseSession.WriteAsync`, which wraps each in a
transaction and takes an advisory lock so retries of the same operation
serialize.

**Two designs compared.** *(1) Join the source tables on every read* vs *(2)
snapshot the displayed values into a read model*. Design (1) always shows
current data but means a "published plan" is just a pointer to live rows, so a
later cancellation or rename silently rewrites history. Design (2) copies the
displayed rows, the window and the publication time into `lab07.snapshots`
(JSON document) at publish time; reads hit that one row. I chose (2) because the
contract requires published plans to *keep their original values*.

**What a cancellation updates.** Only the `trips.status` row (and, transitively,
the live board's count). It does **not** touch `snapshots` — a published plan
from before the cancellation keeps its original rows.

**Transaction boundaries.** *Booking*: one transaction that locks the trip row
(`FOR UPDATE`), checks status, then inserts the receipt — so a concurrent
cancellation and a booking decide on the same authoritative trip state.
*Publication*: the display values are read first, then a single transaction
checks for an existing id and inserts the snapshot row; the
`BeforePublishCommit` hook runs inside it so a failure rolls back with no
partial snapshot.
