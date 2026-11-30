// W40 — Schema validator: two invalid inserts must be rejected (error 121).
//
//   docker compose exec -T mongo mongosh --quiet --file /scripts/lecture05/validation.js

const m = db.getSiblingDB('mobility');

function attempt(label, doc) {
  try {
    m.journey_search.insertOne(doc);
    print(`${label}: INSERT SUCCEEDED (unexpected — validator did not reject)`);
  } catch (e) {
    print(`${label}: rejected, code ${e.code}`);
  }
}

// 1. departureUtc must be a date, not a string.
const badDate = m.journey_search.findOne({ _id: 'LAB05:A' });
badDate._id = 'LAB05:INVALID-DATE';
badDate.departures = badDate.departures.map((d) => ({ ...d }));
badDate.departures[0].departureUtc = '2026-10-02T06:20:00Z';
attempt('string departureUtc', badDate);

// 2. availableSeats must be >= 0.
const badSeats = m.journey_search.findOne({ _id: 'LAB05:A' });
badSeats._id = 'LAB05:INVALID-SEATS';
badSeats.departures = badSeats.departures.map((d) => ({ ...d }));
badSeats.departures[0].availableSeats = NumberInt(-1);
attempt('negative availableSeats', badSeats);

print('(both inserts must report code 121)');
