-- Page composition is separate from the script and survives panel revisions.
ALTER TABLE work_pages ADD COLUMN design JSONB NOT NULL DEFAULT '{}'::jsonb;
