-- Which provider a sign-in was started with, so a flow begun with one can only
-- be finished by the same one (server/siteAuth.js). Additive.
ALTER TABLE sign_in_flows ADD COLUMN IF NOT EXISTS provider TEXT NOT NULL DEFAULT 'google';
