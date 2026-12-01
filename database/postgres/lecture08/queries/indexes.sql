-- Experimental index for the departure search. Test one candidate at a time;
-- drop only the index you created. The primary-key index stays.
--
-- Composite (route_id, scheduled_departure_utc): satisfies the route_id equality,
-- the half-open day range, and the ORDER BY scheduled_departure_utc in one index
-- scan, so the query can stop after LIMIT rows without sorting.
drop index if exists lab08.trips_route_departure;

create index trips_route_departure
    on lab08.trips (route_id, scheduled_departure_utc);
