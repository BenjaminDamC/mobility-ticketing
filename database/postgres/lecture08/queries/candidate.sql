-- Your query goes here. It starts as a copy of the baseline.
-- Keep the columns, ordering and LIMIT. Rewrite the date predicate.
-- query_day is a UTC calendar date. result_limit is 20, or NULL for the full-day check.
--
-- Change from the baseline: instead of casting the column to a date
--   (scheduled_departure_utc at time zone 'UTC')::date = :'query_day'::date
-- which is non-sargable and forces a full scan of the route's rows, express the
-- day as a half-open range on the timestamp itself. That lets a composite index
-- on (route_id, scheduled_departure_utc) satisfy the equality, the range and the
-- ORDER BY in one index scan, and the LIMIT can stop the scan early.
select id, route_id, scheduled_departure_utc, status
from lab08.trips
where route_id = :'route_id'
  and status = 'Scheduled'
  and scheduled_departure_utc >= :'query_day'::timestamptz
  and scheduled_departure_utc <  :'query_day'::timestamptz + interval '1 day'
order by scheduled_departure_utc, id
limit :result_limit;
