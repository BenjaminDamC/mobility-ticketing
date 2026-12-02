#!/usr/bin/env bash
set -uo pipefail
cd ~/mobility-ticketing

docker compose exec -T postgres-l09 bash /lab/run.sh reset >/dev/null 2>&1

S1=$(cat <<'SQL'
\set trip_id T-LAST
\set request_id unsafe-A
\set passenger_id P-A
\i /lab/sql/unsafe-read.sql
SELECT pg_sleep(2);
\i /lab/sql/unsafe-write.sql
SQL
)

S2=$(cat <<'SQL'
\set trip_id T-LAST
\set request_id unsafe-B
\set passenger_id P-B
\i /lab/sql/unsafe-read.sql
SELECT pg_sleep(0.5);
\i /lab/sql/unsafe-write.sql
SQL
)

printf '%s\n' "$S1" | docker compose exec -T postgres-l09 psql -X -U mobility -d mobility_l09 > /tmp/ua.txt 2>&1 &
printf '%s\n' "$S2" | docker compose exec -T postgres-l09 psql -X -U mobility -d mobility_l09 > /tmp/ub.txt 2>&1 &
wait

echo "=== both sessions observed reserved_seats=0 (stale reads) ==="
grep 'Observed reserved_seats' /tmp/ua.txt /tmp/ub.txt
echo "=== final state: reserved_seats=1 but booking_count=2 (counts_agree=f) ==="
docker compose exec -T postgres-l09 bash /lab/run.sh inspect 2>&1 | head -12
