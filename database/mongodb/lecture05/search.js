// W40 — Journey search (embedded-departures model).
//
// Finds direct departures between two stops within [start, end). The model is
// one document per route/stop-pair/day with its departures embedded in an array
// (see setup.js). We $match the outer document, $unwind the departures array so
// each departure becomes its own row, then filter to Scheduled departures inside
// the time window (start inclusive, end exclusive).
//
//   docker compose exec -T mongo mongosh --quiet --file /scripts/lecture05/search.js

const m = db.getSiblingDB('mobility');

function search(cityId, fromStopId, toStopId, start, end) {
  // Reject invalid input up front instead of returning a misleading result.
  if (!cityId || !fromStopId || !toStopId) {
    print('search: cityId, fromStopId and toStopId are required');
    return [];
  }
  if (!(start instanceof Date) || !(end instanceof Date) || end <= start) {
    print('search: start must be before end (end is exclusive)');
    return [];
  }

  return m.journey_search
    .aggregate([
      { $match: { cityId, fromStopId, toStopId } },
      { $unwind: '$departures' },
      {
        $match: {
          'departures.status': 'Scheduled',
          'departures.departureUtc': { $gte: start, $lt: end },
        },
      },
      { $sort: { 'departures.departureUtc': 1 } },
      {
        $project: {
          _id: 0,
          cityId: 1,
          routeId: 1,
          fromStopId: 1,
          toStopId: 1,
          tripId: '$departures.tripId',
          departureUtc: '$departures.departureUtc',
          arrivalUtc: '$departures.arrivalUtc',
          availableSeats: '$departures.availableSeats',
          price: 1,
          currency: 1,
        },
      },
    ])
    .toArray();
}

const start = ISODate('2026-10-02T06:00:00Z');
const end = ISODate('2026-10-02T07:00:00Z');

print('=== First search: CPH Nørreport -> Airport, 06:00–07:00 ===');
printjson(search('CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', start, end));

print('=== Test cases ===');
const cases = [
  ['Nørreport→Airport 06:00–07:00', 'CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', '2026-10-02T06:00:00Z', '2026-10-02T07:00:00Z', ['LAB05-T-OK']],
  ['end at 06:20 (exclusive)', 'CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', '2026-10-02T06:00:00Z', '2026-10-02T06:20:00Z', []],
  ['start at 06:20 (inclusive)', 'CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', '2026-10-02T06:20:00Z', '2026-10-02T07:00:00Z', ['LAB05-T-OK']],
  ['Airport→Nørreport', 'CPH', 'STOP-AIRPORT', 'STOP-NORREPORT', '2026-10-02T06:00:00Z', '2026-10-02T07:00:00Z', ['LAB05-T-E']],
  ['same search on 3 October', 'CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', '2026-10-03T06:00:00Z', '2026-10-03T07:00:00Z', ['LAB05-T-F']],
  ['destination no-match', 'CPH', 'STOP-NORREPORT', 'STOP-NO-MATCH', '2026-10-02T06:00:00Z', '2026-10-02T07:00:00Z', []],
];

let allOk = true;
for (const [label, city, from, to, s, e, expected] of cases) {
  const got = search(city, from, to, ISODate(s), ISODate(e)).map((r) => r.tripId);
  const ok = JSON.stringify(got) === JSON.stringify(expected);
  allOk = allOk && ok;
  print(`${ok ? 'PASS' : 'FAIL'}  ${label}: got ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}`);
}

print('=== invalid input ===');
printjson(search('', 'STOP-NORREPORT', 'STOP-AIRPORT', start, end));        // empty stop id -> []
printjson(search('CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', end, start));      // end <= start -> []

print(allOk ? '\nALL SEARCH TESTS PASSED' : '\nSOME SEARCH TESTS FAILED');
