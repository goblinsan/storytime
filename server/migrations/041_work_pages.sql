-- A graphic novel's pages, and the panels on them.
--
-- The script was one TEXT column: "PAGE 1 / PANEL 1: ..." read as prose by
-- everything that touched it. A panel is a record -- it has a framing, a
-- description of what is drawn, a caption, who speaks and what they say, and
-- one day a picture of its own -- and none of that can be asked of a blob.
--
-- Pages belong to a PART (a chapter), because that is what a chapter of a
-- graphic novel is made of, exactly as a work is made of parts. A storyboard
-- uses the same two tables: a page is a scene and a panel is a shot, which is
-- why the framing lives on the panel rather than being implied by a page.
--
-- Deleting the chapter takes its pages with it, and a page takes its panels:
-- unlike a work and its parts, a panel has no life of its own away from the
-- page it sits on.
CREATE TABLE IF NOT EXISTS work_pages (
  id TEXT PRIMARY KEY,
  work_id TEXT NOT NULL REFERENCES derivative_works(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  -- What the page as a whole is for: a beat, a scene heading, a note to the
  -- artist. Empty on most pages.
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS work_pages_by_work ON work_pages (work_id, page_number);

CREATE TABLE IF NOT EXISTS work_panels (
  id TEXT PRIMARY KEY,
  page_id TEXT NOT NULL REFERENCES work_pages(id) ON DELETE CASCADE,
  panel_number INTEGER NOT NULL,
  -- Wide, medium, close: what the eye is given. A storyboard's shot list is
  -- this column read down the page.
  framing TEXT NOT NULL DEFAULT '',
  -- What is drawn: where, who, what they are doing.
  description TEXT NOT NULL DEFAULT '',
  -- The narration over it, if any.
  caption TEXT NOT NULL DEFAULT '',
  -- Who speaks and what they say: [{ "speaker": "MALAKOR", "line": "..." }].
  -- A list, in order, because two people speak in one panel all the time.
  dialogue TEXT NOT NULL DEFAULT '[]',
  -- ["THKT", "KTANG"]
  sfx TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS work_panels_by_page ON work_panels (page_id, panel_number);
