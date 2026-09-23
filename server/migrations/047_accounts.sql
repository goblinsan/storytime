-- Who a person is to Contesora, and which universes are theirs.
--
-- Additive. The operator's own instance keeps running without a login as the
-- implicit owner of everything; these rows only say so explicitly, so the
-- public site (CONTESORA_PROFILE=public) has something to check. No existing
-- column changes, and no existing query's result does.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  -- The address the person signed in with. Null only for the operator's row
  -- until the public site is told the operator's address (CONTESORA_OPERATOR_EMAIL).
  email TEXT UNIQUE,
  display_name TEXT NOT NULL DEFAULT '',
  is_operator BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ
);

-- There is one operator.
CREATE UNIQUE INDEX IF NOT EXISTS accounts_one_operator ON accounts ((is_operator)) WHERE is_operator;

CREATE TABLE IF NOT EXISTS universe_members (
  universe_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (universe_id, account_id)
);
CREATE INDEX IF NOT EXISTS universe_members_account ON universe_members (account_id);

-- The operator owns everything that exists today.
INSERT INTO accounts (id, display_name, is_operator)
SELECT gen_random_uuid()::text, 'Operator', true
WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE is_operator);

INSERT INTO universe_members (universe_id, account_id, role)
SELECT s.id, a.id, 'owner'
FROM stories s
CROSS JOIN accounts a
WHERE a.is_operator
ON CONFLICT DO NOTHING;
