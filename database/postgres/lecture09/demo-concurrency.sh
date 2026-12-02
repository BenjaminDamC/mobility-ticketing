#!/usr/bin/env bash
set -uo pipefail
cd ~/mobility-ticketing

docker compose exec -T postgres-l09 bash /lab/run.sh reset >/dev/null 2>&1

PSQL() { docker compose exec -T postgres-l09 psql -X -U mobility -d mobility_l09 "$@"; }

# Session A: book the last seat on T-LAST (capacity 1), hold the lock ~3s, then commit.
PSQL -c "BEGIN; SELECT lab09.book('demo-A','passenger-A','T-LAST') AS session_A; SELECT pg_sleep(3); COMMIT;" > /tmp/sa.txt 2>&1 &
A_PID=$!

sleep 1

# Session B: race for the same last seat -> blocks on FOR UPDATE, then is rejected.
PSQL -v ON_ERROR_STOP=0 -c "BEGIN; SET LOCAL lock_timeout='10s'; SELECT lab09.book('demo-B','passenger-B','T-LAST') AS session_B;" > /tmp/sb.txt 2>&1 &
B_PID=$!

wait $A_PID $B_PID

echo "=== session A (should return a booking id) ==="
grep -E 'session_A|demo-A' /tmp/sa.txt | head -4
echo "=== session B (should be rejected) ==="
grep -E 'session_B|ERROR' /tmp/sb.txt | head -4
echo "=== final state (reserved_seats must be 1, exactly one booking) ==="
docker compose exec -T postgres-l09 bash /lab/run.sh inspect 2>&1 | head -12
