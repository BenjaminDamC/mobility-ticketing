// W40 — Updating duplicated data.
//
// LAB05-T-OK is stored in more than one journey document (it is reachable from
// several searches). Cancelling it, moving it, or repricing it therefore has to
// reach every copy — this is the cost of the embedded model's convenience.
//
//   docker compose exec -T mongo mongosh --quiet --file /scripts/lecture05/updates.js

const m = db.getSiblingDB('mobility');

function trips(city, from, to, start, end) {
  return m.journey_search
    .aggregate([
      { $match: { cityId: city, fromStopId: from, toStopId: to } },
      { $unwind: '$departures' },
      {
        $match: {
          'departures.status': 'Scheduled',
          'departures.departureUtc': { $gte: start, $lt: end },
        },
      },
      { $sort: { 'departures.departureUtc': 1 } },
    ])
    .toArray()
    .map((r) => r.departures.tripId);
}

const S06 = ISODate('2026-10-02T06:00:00Z');
const E07 = ISODate('2026-10-02T07:00:00Z');
const S07 = ISODate('2026-10-02T07:00:00Z');
const E08 = ISODate('2026-10-02T08:00:00Z');

// ---------------------------------------------------------------------------
// 1. Cancel LAB05-T-OK everywhere.
// ---------------------------------------------------------------------------
print('=== 1. cancel LAB05-T-OK everywhere ===');
const cancelAll = m.journey_search.updateMany(
  { _id: /^LAB05:/, 'departures.tripId': 'LAB05-T-OK' },
  { $set: { 'departures.$[trip].status': 'Cancelled' } },
  { arrayFilters: [{ 'trip.tripId': 'LAB05-T-OK' }] },
);
print('first run:', JSON.stringify({ matched: cancelAll.matchedCount, modified: cancelAll.modifiedCount }));
print('Nørreport→Airport after cancel:', JSON.stringify(trips('CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', S06, E07)));

// Run the SAME update again — it still matches documents, but nothing to change.
const cancelAgain = m.journey_search.updateMany(
  { _id: /^LAB05:/, 'departures.tripId': 'LAB05-T-OK' },
  { $set: { 'departures.$[trip].status': 'Cancelled' } },
  { arrayFilters: [{ 'trip.tripId': 'LAB05-T-OK' }] },
);
print('second run:', JSON.stringify({ matched: cancelAgain.matchedCount, modified: cancelAgain.modifiedCount }));
print('(matched stays > 0 because the filter still finds the docs; modified is 0 because status is already Cancelled)\n');

// ---------------------------------------------------------------------------
// 2. Make the data inconsistent, then repair.
// ---------------------------------------------------------------------------
print('=== 2. cancel only in document A, then observe the disagreement ===');
load('/scripts/lecture05/reset.js');
m.journey_search.updateOne(
  { _id: 'LAB05:A', 'departures.tripId': 'LAB05-T-OK' },
  { $set: { 'departures.$[trip].status': 'Cancelled' } },
  { arrayFilters: [{ 'trip.tripId': 'LAB05-T-OK' }] },
);
const aTrips = trips('CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', S06, E07);
const cTrips = trips('CPH', 'STOP-NORREPORT', 'STOP-CENTRAL', S06, E07);
print('Nørreport→Airport  (via A):', JSON.stringify(aTrips));
print('Nørreport→Central  (via C):', JSON.stringify(cTrips));
print('the two searches now disagree about LAB05-T-OK\n');

print('=== repair: cancel the remaining copy ===');
m.journey_search.updateMany(
  { _id: /^LAB05:/, 'departures.tripId': 'LAB05-T-OK' },
  { $set: { 'departures.$[trip].status': 'Cancelled' } },
  { arrayFilters: [{ 'trip.tripId': 'LAB05-T-OK' }] },
);
print('Nørreport→Airport:', JSON.stringify(trips('CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', S06, E07)));
print('Nørreport→Central:', JSON.stringify(trips('CPH', 'STOP-NORREPORT', 'STOP-CENTRAL', S06, E07)));
print('both agree again (no LAB05-T-OK)\n');

// ---------------------------------------------------------------------------
// 3. Move the departure.
// ---------------------------------------------------------------------------
print('=== 3. move LAB05-T-OK to 07:05 ===');
load('/scripts/lecture05/reset.js');
m.journey_search.updateMany(
  { _id: /^LAB05:/, 'departures.tripId': 'LAB05-T-OK' },
  {
    $set: {
      'departures.$[trip].departureUtc': ISODate('2026-10-02T07:05:00Z'),
      'departures.$[trip].arrivalUtc': ISODate('2026-10-02T07:25:00Z'),
    },
  },
  { arrayFilters: [{ 'trip.tripId': 'LAB05-T-OK' }] },
);
print('06:00–07:00:', JSON.stringify(trips('CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', S06, E07)));
print('07:00–08:00:', JSON.stringify(trips('CPH', 'STOP-NORREPORT', 'STOP-AIRPORT', S07, E08)));
print('(06:00–07:00 no longer finds it; 07:00–08:00 does)\n');

// ---------------------------------------------------------------------------
// 4. Change the displayed price for CPH + LINE-M2.
// ---------------------------------------------------------------------------
print('=== 4. repricing CPH + LINE-M2 (36.00 -> 40.00) ===');
load('/scripts/lecture05/reset.js');
m.journey_search.updateMany(
  { cityId: 'CPH', routeId: 'LINE-M2' },
  { $set: { price: NumberDecimal('40.00') } },
);
const priced = m.journey_search
  .find({ _id: /^LAB05:/ }, { _id: 1, cityId: 1, routeId: 1, price: 1 })
  .toArray()
  .sort((a, b) => a._id.localeCompare(b._id));
for (const d of priced) {
  print(`${d._id}  city=${d.cityId}  route=${d.routeId}  price=${d.price.toString()}`);
}
print('\nDocument D keeps 36.00 even though it has routeId LINE-M2, because it is in');
print('LAB-OTHER-CITY — the repricing is scoped to CPH, so D is (correctly) untouched.');
print('Document B keeps 36.00 because its routeId is LAB-OTHER-ROUTE.');
