// W40 — Alternative model: one document per trip + stop-pair.
//
// Instead of embedding many departures in one journey document, store each dated
// trip/stop-pair as its own document in journey_search_by_trip. The same search
// then becomes a plain find() with no array work, but the outer fields (city,
// route, price) are repeated in every departure document.
//
//   docker compose exec -T mongo mongosh --quiet --file /scripts/lecture05/alternative.js

const m = db.getSiblingDB('mobility');

// ---------------------------------------------------------------------------
// Build the collection from the embedded model.
// ---------------------------------------------------------------------------
if (!m.getCollectionNames().includes('journey_search_by_trip')) {
  m.createCollection('journey_search_by_trip');
} else {
  m.journey_search_by_trip.deleteMany({
    $or: [{ _id: /^LAB05:/ }, { tripId: /^LAB05-/ }],
  });
}

const journeys = m.journey_search.find({ _id: /^LAB05:/ }).toArray();
const docs = [];
for (const journey of journeys) {
  for (const departure of journey.departures) {
    docs.push({
      // city + route + origin + destination + trip uniquely identifies the pair.
      _id: `${journey.cityId}:${journey.routeId}:${journey.fromStopId}:${journey.toStopId}:${departure.tripId}`,
      cityId: journey.cityId,
      routeId: journey.routeId,
      fromStopId: journey.fromStopId,
      toStopId: journey.toStopId,
      tripId: departure.tripId,
      departureUtc: departure.departureUtc,
      arrivalUtc: departure.arrivalUtc,
      status: departure.status,
      availableSeats: departure.availableSeats,
      price: journey.price,
      currency: journey.currency,
      schemaVersion: NumberInt(1),
    });
  }
}
m.journey_search_by_trip.insertMany(docs);
print('built journey_search_by_trip with', m.journey_search_by_trip.countDocuments({ tripId: /^LAB05-/ }), 'documents (expect 10)');

// ---------------------------------------------------------------------------
// The same search, now a plain find().
// ---------------------------------------------------------------------------
function searchByTrip(cityId, fromStopId, toStopId, start, end) {
  return m.journey_search_by_trip
    .find(
      {
        cityId,
        fromStopId,
        toStopId,
        status: 'Scheduled',
        departureUtc: { $gte: start, $lt: end },
      },
      {
        _id: 0,
        cityId: 1,
        routeId: 1,
        fromStopId: 1,
        toStopId: 1,
        tripId: 1,
        departureUtc: 1,
        arrivalUtc: 1,
        availableSeats: 1,
        price: 1,
        currency: 1,
      },
    )
    .sort({ departureUtc: 1 })
    .toArray();
}

print('\n=== same test cases against journey_search_by_trip ===');
const cases = [
  ['Nørreport→Airport 06:00–07:00', 'CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', '2026-10-02T06:00:00Z', '2026-10-02T07:00:00Z', ['LAB05-T-OK']],
  ['end at 06:20', 'CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', '2026-10-02T06:00:00Z', '2026-10-02T06:20:00Z', []],
  ['start at 06:20', 'CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', '2026-10-02T06:20:00Z', '2026-10-02T07:00:00Z', ['LAB05-T-OK']],
  ['Airport→Nørreport', 'CPH', 'STOP-AIRPORT', 'STOP-NORREPORT', '2026-10-02T06:00:00Z', '2026-10-02T07:00:00Z', ['LAB05-T-E']],
  ['3 October', 'CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', '2026-10-03T06:00:00Z', '2026-10-03T07:00:00Z', ['LAB05-T-F']],
  ['no-match destination', 'CPH', 'STOP-NORREPORT', 'STOP-NO-MATCH', '2026-10-02T06:00:00Z', '2026-10-02T07:00:00Z', []],
];
let allOk = true;
for (const [label, c, f, t, s, e, expected] of cases) {
  const got = searchByTrip(c, f, t, ISODate(s), ISODate(e)).map((r) => r.tripId);
  const ok = JSON.stringify(got) === JSON.stringify(expected);
  allOk = allOk && ok;
  print(`${ok ? 'PASS' : 'FAIL'}  ${label}: got ${JSON.stringify(got)}`);
}

// ---------------------------------------------------------------------------
// Cancel LAB05-T-OK — how many documents change now?
// ---------------------------------------------------------------------------
print('\n=== cancel LAB05-T-OK in the by-trip model ===');
const cancel = m.journey_search_by_trip.updateMany(
  { tripId: 'LAB05-T-OK' },
  { $set: { status: 'Cancelled' } },
);
print('documents matched/modified:', JSON.stringify({ matched: cancel.matchedCount, modified: cancel.modifiedCount }));
print('(T-OK lives in 2 documents — one per searchable destination — so 2 change here)');

print(`
=== Comparing the two models ===
- journey_search (embedded): the search needs $unwind + two $match stages; a trip
  change must reach every document that embeds it (updateMany + arrayFilters).
  Fewer, larger documents; the common read is one find().
- journey_search_by_trip (one per trip): the search is a plain find() with no
  array work, and a cancellation updates only the matching trip documents — but
  the outer fields (city, route, price) are duplicated across every departure,
  and the collection has more documents.

Decision for next week: I would continue with the EMBEDDED model
(journey_search). Journey search is read-heavy and always reads the departures
together with the route/price, which is exactly what embedding optimises for. The
extra write cost (reaching every copy on a change) is acceptable because
cancellations/repricing are rarer than searches, and the update is one
updateMany with an array filter.`);
