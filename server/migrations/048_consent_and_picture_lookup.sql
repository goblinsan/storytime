-- Which version of the privacy notice each account accepted, and when
-- (server/privacy.js). Additive; the operator's instance never reads it.
CREATE TABLE IF NOT EXISTS consents (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  notice_version TEXT NOT NULL,
  accepted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, notice_version)
);

-- The public site looks a kept picture up by its address on every request
-- for it (server/scope.js, membersOnlyPictures).
CREATE INDEX IF NOT EXISTS media_assets_url ON media_assets (url);
