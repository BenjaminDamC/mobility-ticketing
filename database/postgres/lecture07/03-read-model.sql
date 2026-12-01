-- Persistent storage for published dispatch plans (the snapshot read model).
-- One row per publication: the plan identity, the time window it was published
-- for, the publication time, and the displayed rows as a JSON document. Storing
-- the rows here (not joining back to routes/trips) is what keeps a published
-- plan unchanged when a trip is later cancelled or a route renamed.
create table lab07.snapshots (
    id                text        primary key,
    from_utc          timestamptz not null,
    to_utc            timestamptz not null,
    published_at_utc  timestamptz not null,
    routes            jsonb       not null
);
