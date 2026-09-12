-- Where a plate falls in the prose it interrupts: the number of paragraphs
-- before it. NULL is a page that is not placed into prose at all, which is
-- every page of a graphic novel and a plate nobody has placed yet.
ALTER TABLE work_pages ADD COLUMN after_paragraph INTEGER;
