-- Decrements a seat-availability counter only if it is a positive integer.
-- Runs atomically inside Redis, so no other request can change the value between
-- the check and the decrement (Redis executes a script as a single unit).
--
--   docker compose exec -T redis redis-cli --eval /scripts/lecture06/decrement_if_positive.lua availability:LAB06:TRIP-ONE
--
-- Returns: the new count (>=0), -1 if already zero, or {err=...} if unknown/invalid.

local value = redis.call('GET', KEYS[1])
if not value then return {err = 'availability unknown'} end
local current = tonumber(value)
if not current or current < 0 or current % 1 ~= 0 then
  return {err = 'invalid availability'}
end
if current == 0 then return -1 end
return redis.call('DECR', KEYS[1])
