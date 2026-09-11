-- The work a picture was drawn for.
--
-- A universe draws in the style of its active work, so the same character can
-- have a painted portrait from the story and an inked one from the graphic
-- novel made of it. Without saying which is which, the new pictures sat among
-- the old with nothing to tell them apart, and each record showed whichever
-- came first. A picture made from a proposal is tagged with the work whose
-- style drew it; one uploaded by hand belongs to no work until it is given
-- one. Deleting the work leaves its pictures, untagged.
ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS work_id TEXT
  REFERENCES derivative_works(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS media_assets_by_work ON media_assets (work_id);
