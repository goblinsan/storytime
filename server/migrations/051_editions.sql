-- Published works: a frozen copy of a story that anyone can read at
-- /read/<slug>, without signing in (server/editions.js). Additive.
CREATE TABLE IF NOT EXISTS editions (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL UNIQUE REFERENCES derivative_works(id) ON DELETE CASCADE,
  universe_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  type TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  -- The kept pictures this copy may show: nothing else is served under it.
  pictures TEXT[] NOT NULL DEFAULT '{}',
  published_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  first_published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  withdrawn_at TIMESTAMPTZ
);
