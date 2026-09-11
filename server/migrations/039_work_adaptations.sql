-- A work made from another, and who a work is for.
--
-- A graphic novel of a story, a screenplay of a novel, a podcast of either:
-- the same telling in another form. The new work records what it adapts, and
-- each of its parts records the part it adapts, so the agent writing a page of
-- the graphic novel is handed the chapter it comes from rather than a summary
-- of the whole story. Deleting the original leaves the adaptation standing,
-- unlinked: it is a work in its own right once it exists.
--
-- The audience is a rating the agent writes to (all_ages, pg, pg13, r), or ''
-- for none given. It is the work's; its parts are written to their work's.
ALTER TABLE derivative_works ADD COLUMN IF NOT EXISTS adapted_from_id TEXT
  REFERENCES derivative_works(id) ON DELETE SET NULL;
ALTER TABLE derivative_works ADD COLUMN IF NOT EXISTS audience TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS derivative_works_by_source ON derivative_works (adapted_from_id);
