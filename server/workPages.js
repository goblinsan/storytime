/**
 * A script, read as pages and panels.
 *
 * The agent writes a chapter of a graphic novel as a comic script, because
 * that is what a comic script is for: "PAGE 3 / PANEL 2: Malakor holds
 * position... / CAPTION: ... / MALAKOR: ... / SFX: THKT". Once it is written,
 * the panels are the records -- each edited, drawn and reordered on its own --
 * and this file is the one place that turns the written form into them.
 *
 * It is a parse, not a migration: run on first read (adoptPages), tested here
 * rather than in SQL that has already run on somebody's universe. The same
 * shape reads a storyboard, where a page is a scene and a panel is a SHOT.
 */
import { randomUUID } from 'node:crypto';

const WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};

const numberIn = (raw) => {
  const said = String(raw ?? '').trim().toLowerCase();
  if (/^\d+$/.test(said)) return Number(said);
  return WORDS[said] ?? null;
};

const PAGE = /^(?:PAGE|SCENE)\s+([A-Za-z0-9]+)\s*[:.-]?\s*(.*)$/;
const PANEL = /^(?:PANEL|SHOT|FRAME)\s+([A-Za-z0-9]+)\s*[:.-]?\s*(.*)$/;
const CAPTION = /^CAPTION\s*\d*\s*[:.]\s*(.*)$/;
const SFX = /^(?:SFX|SOUND|SOUNDS)\s*[:.]\s*(.*)$/;
const FRAMING = /^(?:FRAMING|SHOT TYPE|ANGLE)\s*[:.]\s*(.*)$/;
/** A speaker is written in capitals, which is how a script says who talks. */
const SPEAKER = /^([A-Z][A-Z0-9 .'’-]{0,30}?)\s*(\([^)]*\))?\s*[:.]\s*(.+)$/;
const NOT_A_SPEAKER = new Set(['CAPTION', 'SFX', 'SOUND', 'SOUNDS', 'FRAMING', 'ANGLE', 'NOTE', 'PAGE', 'PANEL', 'SHOT', 'FRAME', 'SHOT TYPE']);

/** What the eye is given, when the description says so and nobody wrote it down. */
const FRAMINGS = [
  ['extreme close', 'Extreme close'], ['close-up', 'Close'], ['close on', 'Close'],
  ['tight on', 'Close'], ['medium shot', 'Medium'], ['medium', 'Medium'],
  ['wide establishing', 'Establishing'], ['establishing', 'Establishing'],
  ['wide shot', 'Wide'], ['wide', 'Wide'], ['overhead', 'Overhead'], ['aerial', 'Overhead'],
  ['insert', 'Insert'], ['two-shot', 'Two shot'],
];

const framingIn = (description) => {
  const said = String(description ?? '').toLowerCase();
  for (const [needle, name] of FRAMINGS) if (said.includes(needle)) return name;
  return '';
};

const join = (was, line) => (was ? `${was}\n${line}` : line);

/**
 * The pages a script is written as, or null when it is not written as pages
 * at all -- prose, or an apology, or a chapter that says PAGE nowhere.
 */
export function parseScript(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const pages = [];
  let page = null;
  let panel = null;

  const openPage = (number, note = '') => {
    page = { pageNumber: number ?? pages.length + 1, note: note.trim(), panels: [] };
    pages.push(page);
    panel = null;
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    const pageHead = line.match(PAGE);
    if (pageHead && numberIn(pageHead[1]) !== null) {
      openPage(numberIn(pageHead[1]), pageHead[2]);
      continue;
    }

    const panelHead = line.match(PANEL);
    if (panelHead && numberIn(panelHead[1]) !== null) {
      // A script that starts straight in on panels still has a page: one.
      if (!page) openPage(1);
      panel = {
        panelNumber: numberIn(panelHead[1]) ?? page.panels.length + 1,
        framing: '',
        description: (panelHead[2] ?? '').trim(),
        caption: '',
        dialogue: [],
        sfx: [],
      };
      page.panels.push(panel);
      continue;
    }

    if (!panel) {
      // Before the first panel: whatever is said belongs to the page.
      if (page) page.note = join(page.note, line);
      continue;
    }

    const caption = line.match(CAPTION);
    if (caption) { panel.caption = join(panel.caption, caption[1].trim()); continue; }

    const sfx = line.match(SFX);
    if (sfx) {
      for (const one of sfx[1].split(/[,/]| {2,}/)) if (one.trim()) panel.sfx.push(one.trim());
      continue;
    }

    const framing = line.match(FRAMING);
    if (framing) { panel.framing = framing[1].trim(); continue; }

    const speaker = line.match(SPEAKER);
    if (speaker && !NOT_A_SPEAKER.has(speaker[1].trim().toUpperCase())) {
      panel.dialogue.push({
        speaker: speaker[1].trim(),
        line: [speaker[2]?.trim(), speaker[3].trim()].filter(Boolean).join(' '),
      });
      continue;
    }

    panel.description = join(panel.description, line);
  }

  const kept = pages.filter((p) => p.panels.length > 0);
  if (!kept.length) return null;
  for (const p of kept) {
    for (const one of p.panels) if (!one.framing) one.framing = framingIn(one.description);
  }
  return kept;
}

/**
 * Prose split into paragraphs, exactly as the reader splits it.
 *
 * A plate is placed by counting the paragraphs before it, so the count here
 * and the count in the reader have to be the same count: split differently and
 * every plate in the chapter lands one passage out. The reader's own split is
 * src/editorial/readerText.ts, and a test holds the two together.
 */
export function proseParagraphs(content) {
  return String(content ?? '').split(/\n{2,}/).map((chunk) => chunk.trim()).filter(Boolean);
}

/**
 * The pages of a part, adopting them from its script the first time they are
 * asked for. Nothing is adopted once a page exists: from then on the records
 * are the work, and the script column is what they were made from.
 */
export async function readPages(db, workId) {
  const pages = await db.all(`
    SELECT id, page_number AS "pageNumber", note, design, after_paragraph AS "afterParagraph"
    FROM work_pages WHERE work_id = ? ORDER BY page_number, created_at
  `, workId);
  if (pages.length) return withPanels(db, pages);

  const work = await db.get('SELECT id, content FROM derivative_works WHERE id = ?', workId);
  const parsed = work ? parseScript(work.content) : null;
  if (!parsed) return [];
  // Two readers can arrive at an unadopted chapter at once -- a page and its
  // own retry, or two tabs -- and both find nothing. One page number to a
  // chapter is a unique index (migration 042), so the second writer's INSERT
  // is refused and the whole attempt rolls back rather than doubling it.
  try {
    await db.transaction(async (tx) => writePages(tx, workId, parsed));
  } catch (error) {
    const already = await db.get('SELECT id FROM work_pages WHERE work_id = ? LIMIT 1', workId);
    if (!already) throw error;
  }
  // Read again rather than returning what was written: the rows are the
  // answer whoever wrote them.
  const adopted = await db.all(`
    SELECT id, page_number AS "pageNumber", note, design, after_paragraph AS "afterParagraph"
    FROM work_pages WHERE work_id = ? ORDER BY page_number, created_at
  `, workId);
  return withPanels(db, adopted);
}

async function withPanels(db, pages) {
  if (!pages.length) return [];
  const rows = await db.all(`
    SELECT id, page_id AS "pageId", panel_number AS "panelNumber", framing, description,
           caption, dialogue, sfx
    FROM work_panels WHERE page_id = ANY(?::text[]) ORDER BY panel_number, created_at
  `, pages.map((p) => p.id));
  const byPage = new Map();
  for (const row of rows) {
    const panel = {
      ...row,
      dialogue: parseList(row.dialogue),
      sfx: parseList(row.sfx),
    };
    delete panel.pageId;
    if (!byPage.has(row.pageId)) byPage.set(row.pageId, []);
    byPage.get(row.pageId).push(panel);
  }
  return pages.map((p) => ({ ...p, panels: byPage.get(p.id) ?? [] }));
}

export function parseList(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(String(value ?? '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Write parsed pages, in order, as rows. */
export async function writePages(db, workId, pages) {
  const now = new Date().toISOString();
  for (const [i, page] of pages.entries()) {
    const pageId = randomUUID();
    await db.run(`
      INSERT INTO work_pages (id, work_id, page_number, note, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `, pageId, workId, page.pageNumber ?? i + 1, page.note ?? '', now, now);
    for (const [j, panel] of (page.panels ?? []).entries()) {
      await db.run(`
        INSERT INTO work_panels
          (id, page_id, panel_number, framing, description, caption, dialogue, sfx, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, randomUUID(), pageId, panel.panelNumber ?? j + 1, panel.framing ?? '',
      panel.description ?? '', panel.caption ?? '',
      JSON.stringify(panel.dialogue ?? []), JSON.stringify(panel.sfx ?? []), now, now);
    }
  }
}
