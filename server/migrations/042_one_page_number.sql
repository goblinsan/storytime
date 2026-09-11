-- One page number to a chapter.
--
-- Adoption reads a chapter's pages, finds none, and writes them from the
-- script. Two readers arriving together both found none and both wrote: the
-- board showed page 1, page 2, page 1, page 2 -- every panel twice. The rule
-- that was only ever implied by the reading order is a rule, so the database
-- holds it, and the second writer now loses instead of doubling the chapter.
DELETE FROM work_pages a
  USING work_pages b
  WHERE a.work_id = b.work_id
    AND a.page_number = b.page_number
    AND (a.created_at, a.id) > (b.created_at, b.id);

CREATE UNIQUE INDEX IF NOT EXISTS work_pages_one_per_number ON work_pages (work_id, page_number);
