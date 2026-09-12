-- A panel can be drawn.
--
-- A panel is the unit an artist works in: it says what is in the frame, how
-- it is framed, and who speaks in it, which is a better brief for a picture
-- than a chapter or a character sheet ever was. media_assets already allows
-- the kind 'panel'; what it did not allow was a panel as a SUBJECT, so a
-- picture drawn for one had nothing to hang on.
--
-- The constraint is re-declared whole, as every widening before it has been
-- (030 universe, 031 event, 034 technology), because that is the only way to
-- change a CHECK and the only way the list stays readable in one place.
ALTER TABLE media_assets DROP CONSTRAINT IF EXISTS media_assets_subject_type_check;
ALTER TABLE media_assets ADD CONSTRAINT media_assets_subject_type_check
  CHECK (subject_type IS NULL OR subject_type = ANY (ARRAY[
    'character'::text,
    'location'::text,
    'item'::text,
    'faction_crest'::text,
    'creature'::text,
    'universe'::text,
    'event'::text,
    'technology'::text,
    'panel'::text
  ]));
