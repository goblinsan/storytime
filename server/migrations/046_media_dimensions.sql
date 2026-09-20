-- A picture's own shape, recorded when it is kept: a plate in an illustrated
-- work can take it, and the printed sheets are measured before any picture
-- loads. Additive; rows kept before this have no size until they are read.
ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS width INTEGER;
ALTER TABLE media_assets ADD COLUMN IF NOT EXISTS height INTEGER;
