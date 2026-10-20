/**
 * What a universe's rows are, apart from any one database (server/universeExport.js, server/awayCopy.js): every
 * table with a project_id, these tables that belong to it through a parent, and not these two, which are left out
 * on purpose: image sources (they hold the operator's own image generator settings) and who else belongs to the
 * universe (their addresses are theirs).
 */
export const LEFT_OUT = new Set(['image_sources', 'universe_members']);

/** Tables that belong to a universe through a parent rather than a column of their own. */
export const CHILDREN = {
  arc_acts: 'SELECT x.* FROM arc_acts x JOIN story_arcs a ON a.id = x.arc_id WHERE a.project_id = ?',
  bestiary_ranges: 'SELECT r.* FROM bestiary_ranges r JOIN bestiary b ON b.id = r.bestiary_id WHERE b.project_id = ?',
  work_characters: 'SELECT c.* FROM work_characters c JOIN derivative_works w ON w.id = c.work_id WHERE w.project_id = ?',
  work_drafts: 'SELECT d.* FROM work_drafts d JOIN derivative_works w ON w.id = d.work_id WHERE w.project_id = ?',
  work_pages: 'SELECT p.* FROM work_pages p JOIN derivative_works w ON w.id = p.work_id WHERE w.project_id = ?',
  work_panels: 'SELECT n.* FROM work_panels n JOIN work_pages p ON p.id = n.page_id JOIN derivative_works w ON w.id = p.work_id WHERE w.project_id = ?',
};
