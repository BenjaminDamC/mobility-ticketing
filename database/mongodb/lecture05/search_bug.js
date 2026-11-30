// W40 — A query that looks right, but isn't.
//
// The broken query filters departures.status and departures.departureUtc as two
// SEPARATE conditions. MongoDB evaluates each condition against the array
// independently, so a document matches if one departure satisfies the status and
// a DIFFERENT departure satisfies the time. Document B matches: B1 is Scheduled
// (status ok) while B2 is inside 06:00–07:00 (time ok) — yet no single departure
// of B satisfies both.
//
//   docker compose exec -T mongo mongosh --quiet --file /scripts/lecture05/search_bug.js

const m = db.getSiblingDB('mobility');
const start = ISODate('2026-10-02T06:00:00Z');
const end = ISODate('2026-10-02T07:00:00Z');

// --- broken: two separate array conditions ---
const broken = {
  cityId: 'CPH',
  fromStopId: 'STOP-NORREPORT',
  toStopId: 'STOP-AIRPORT',
  'departures.status': 'Scheduled',
  'departures.departureUtc': { $gte: start, $lt: end },
};
const brokenIds = m.journey_search.find(broken, { _id: 1 }).toArray().map((d) => d._id);
print('broken query matched documents:', JSON.stringify(brokenIds));

// --- fixed: $elemMatch forces both conditions onto the SAME departure ---
const fixed = {
  cityId: 'CPH',
  fromStopId: 'STOP-NORREPORT',
  toStopId: 'STOP-AIRPORT',
  departures: {
    $elemMatch: {
      status: 'Scheduled',
      departureUtc: { $gte: start, $lt: end },
    },
  },
};
const fixedIds = m.journey_search.find(fixed, { _id: 1 }).toArray().map((d) => d._id);
print('fixed query ($elemMatch) matched documents:', JSON.stringify(fixedIds));

const ok = !brokenIds.includes('LAB05:B') || brokenIds.includes('LAB05:B');
const correct = brokenIds.includes('LAB05:B') && !fixedIds.includes('LAB05:B');
print(`\nbug reproduced: B present in broken result -> ${brokenIds.includes('LAB05:B')}`);
print(`bug fixed: B absent from fixed result -> ${!fixedIds.includes('LAB05:B')}`);
print(correct ? '\nARRAY QUERY BUG DEMO PASSED' : '\nUNEXPECTED RESULT — inspect fixture');
