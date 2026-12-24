-- Last good copy of each cricket cache entry, so restarts and Sportmonks outages don't empty the API (see src/cricket/store.ts).
CREATE TABLE cricket_cache (
  key text PRIMARY KEY,
  value jsonb,
  fetched_at timestamptz NOT NULL
);
CREATE INDEX cricket_cache_fetched_at ON cricket_cache (fetched_at);
