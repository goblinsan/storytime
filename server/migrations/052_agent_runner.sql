-- The agent runner (docs/agent-runner.md): an author's own computer answering
-- the agent work they ask for on the site. Additive.

-- Who filed a request, so it goes to that person's runner.
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS filed_by TEXT REFERENCES accounts(id) ON DELETE SET NULL;

-- A paired runner: one account, one device. Only the token's hash is kept.
CREATE TABLE IF NOT EXISTS runner_devices (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT '',
  token_hash TEXT NOT NULL UNIQUE,
  agents JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS runner_devices_account ON runner_devices (account_id);

-- A pairing in progress: the device shows the short code, the author approves
-- it while signed in, and the device collects its token once.
CREATE TABLE IF NOT EXISTS runner_pairings (
  device_code_hash TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
  approved_at TIMESTAMPTZ,
  collected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);

-- A piece of agent work for one account's runner. The prompt is never stored:
-- it lives in the server's memory until the runner claims it.
CREATE TABLE IF NOT EXISTS runner_jobs (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  universe_id TEXT REFERENCES stories(id) ON DELETE CASCADE,
  request_id TEXT,
  kind TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  trusted BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'claimed', 'answered', 'failed', 'expired')),
  generation INTEGER NOT NULL DEFAULT 0,
  secret_hash TEXT,
  device_id TEXT REFERENCES runner_devices(id) ON DELETE SET NULL,
  lease_until TIMESTAMPTZ,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS runner_jobs_open ON runner_jobs (account_id) WHERE status IN ('open', 'claimed');
