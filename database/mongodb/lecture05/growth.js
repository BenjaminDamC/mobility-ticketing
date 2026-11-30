// W40 — How large can the document get? Measure 100 vs 1000 embedded departures.
//
//   docker compose exec -T mongo mongosh --quiet --file /scripts/lecture05/growth.js

const m = db.getSiblingDB('mobility');
const original = m.journey_search.findOne({ _id: 'LAB05:A' });

function measure(n) {
  const growth = { ...original, _id: 'LAB05:GROWTH' };
  growth.departures = Array.from({ length: n }, (_, i) => ({
    ...original.departures[0],
    tripId: `LAB05-GROWTH-${i}`,
  }));
  m.journey_search.deleteOne({ _id: 'LAB05:GROWTH' });
  m.journey_search.insertOne(growth);
  return m.journey_search
    .aggregate([
      { $match: { _id: 'LAB05:GROWTH' } },
      {
        $project: {
          _id: 0,
          bytes: { $bsonSize: '$$ROOT' },
          departures: { $size: '$departures' },
        },
      },
    ])
    .toArray()[0];
}

const r100 = measure(100);
const r1000 = measure(1000);
m.journey_search.deleteOne({ _id: 'LAB05:GROWTH' });

print('100 departures:', JSON.stringify(r100));
print('1000 departures:', JSON.stringify(r1000));
print(`\nbytes/departure at 1000: ${(r1000.bytes / 1000).toFixed(1)} (vs 100: ${(r100.bytes / 100).toFixed(1)})`);

print(`
How to limit growth (my decision):
  Split the document by day (one document per route/stop-pair/day — which this
  fixture already does via serviceDate) and cap the number of embedded departures
  per day. A bounded day-of-departures window keeps documents from growing
  without limit while still serving the common "departures today/tomorrow" read
  with one find().`);
