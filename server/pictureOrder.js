/**
 * Which of a record's pictures comes first: those drawn for the universe's
 * active work, then the newest. A graphic novel made the active work shows its
 * inked portraits ahead of the story's painted ones, and the other way round
 * when the story is active again. Every surface that picks a record's picture
 * orders by this; a test holds them to it.
 */
export const ACTIVE_WORK_FIRST = 'coalesce(work_id = (SELECT active_work_id FROM stories '
  + 'WHERE stories.id = media_assets.project_id), false) DESC, created_at DESC';
