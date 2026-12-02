-- Booking function for MobilityTicketing (W45 transactions).
--
-- Runs in the caller's transaction; it must not COMMIT. The single trip row is
-- locked with FOR UPDATE so that competing requests for the same trip serialise:
-- the second request waits until the first commits, then sees the updated seat
-- count and is rejected. That is what keeps reserved_seats <= capacity.

CREATE OR REPLACE FUNCTION lab09.book(
    p_request_id text,
    p_passenger_id text,
    p_trip_id text
)
RETURNS bigint
LANGUAGE plpgsql
AS $$
DECLARE
    v_status text;
    v_capacity integer;
    v_reserved integer;
    v_existing_id bigint;
    v_existing_passenger text;
    v_existing_trip text;
    v_booking_id bigint;
BEGIN
    -- 1. Lock the trip row and read its current state. This is the serialisation
    --    point for the last-seat invariant.
    SELECT status, capacity, reserved_seats
      INTO v_status, v_capacity, v_reserved
      FROM lab09.trips
     WHERE id = p_trip_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'trip % does not exist', p_trip_id;
    END IF;

    -- 2. Idempotency. A replay of the same request returns the original booking,
    --    even if the trip has since filled up or been cancelled. Reusing the
    --    request id for a different passenger or trip is a conflict.
    SELECT id, passenger_id, trip_id
      INTO v_existing_id, v_existing_passenger, v_existing_trip
      FROM lab09.bookings
     WHERE request_id = p_request_id;

    IF FOUND THEN
        IF v_existing_passenger = p_passenger_id AND v_existing_trip = p_trip_id THEN
            RETURN v_existing_id;
        END IF;
        RAISE EXCEPTION 'request % was already used for a different booking', p_request_id;
    END IF;

    -- 3. A new request needs a schedulable trip with a free seat.
    IF v_status = 'Cancelled' THEN
        RAISE EXCEPTION 'trip % is cancelled', p_trip_id;
    END IF;
    IF v_reserved >= v_capacity THEN
        RAISE EXCEPTION 'trip % is full', p_trip_id;
    END IF;

    -- 4. Reserve the seat and record the booking atomically.
    UPDATE lab09.trips
       SET reserved_seats = reserved_seats + 1
     WHERE id = p_trip_id;

    INSERT INTO lab09.bookings (request_id, passenger_id, trip_id)
    VALUES (p_request_id, p_passenger_id, p_trip_id)
    RETURNING id INTO v_booking_id;

    RETURN v_booking_id;
END;
$$;
