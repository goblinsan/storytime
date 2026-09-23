import db from './db.js';
import { readKept } from './mediaStore.js';
import { zip } from './zip.js';

/**
 * A universe as one file: its records as JSON, and its pictures.
 *
 * Version 1 of the export (opening-contesora.md, phase 2): a zip holding
 * universe.json and a pictures/ folder. universe.json carries every row of
 * every table that belongs to the universe, by table name, so nothing written
 * is left out, plus the pictures each kept address maps to. Two things are
 * left out on purpose: image sources (they hold the operator's own image
 * generator settings) and who else belongs to the universe (their addresses
 * are theirs).
 */

export const EXPORT_FORMAT = 'contesora.universe';
export const EXPORT_VERSION = 1;

const LEFT_OUT = new Set(['image_sources', 'universe_members']);

/** Tables that belong to a universe through a parent rather than a column of their own. */
const CHILDREN = {
  arc_acts: 'SELECT x.* FROM arc_acts x JOIN story_arcs a ON a.id = x.arc_id WHERE a.project_id = ?',
  bestiary_ranges: 'SELECT r.* FROM bestiary_ranges r JOIN bestiary b ON b.id = r.bestiary_id WHERE b.project_id = ?',
  work_characters: 'SELECT c.* FROM work_characters c JOIN derivative_works w ON w.id = c.work_id WHERE w.project_id = ?',
  work_drafts: 'SELECT d.* FROM work_drafts d JOIN derivative_works w ON w.id = d.work_id WHERE w.project_id = ?',
  work_pages: 'SELECT p.* FROM work_pages p JOIN derivative_works w ON w.id = p.work_id WHERE w.project_id = ?',
  work_panels: 'SELECT n.* FROM work_panels n JOIN work_pages p ON p.id = n.page_id JOIN derivative_works w ON w.id = p.work_id WHERE w.project_id = ?',
};

const KEPT = /^\/media-files\/([0-9a-f]{16}\.(?:png|jpe?g|webp|gif))$/;

export async function exportUniverse(universeId, { now = new Date(), read = readKept } = {}) {
  const universe = await db.get('SELECT * FROM stories WHERE id = ?', universeId);
  if (!universe) return null;

  const owned = await db.all(`
    SELECT table_name AS name FROM information_schema.columns
    WHERE table_schema = current_schema() AND column_name = 'project_id'
    ORDER BY table_name
  `);
  const tables = {};
  const files = [];
  const binary = (table, row) => {
    for (const [column, value] of Object.entries(row)) {
      if (!Buffer.isBuffer(value)) continue;
      const file = `files/${table}/${row.id ?? files.length}-${column}`;
      files.push({ name: file, data: value });
      row[column] = { file };
    }
    return row;
  };
  for (const { name } of owned) {
    if (LEFT_OUT.has(name)) continue;
    const rows = await db.all(`SELECT * FROM ${name} WHERE project_id = ?`, universeId);
    if (rows.length) tables[name] = rows.map((row) => binary(name, row));
  }
  for (const [name, sql] of Object.entries(CHILDREN)) {
    const rows = await db.all(sql, universeId);
    if (rows.length) tables[name] = rows.map((row) => binary(name, row));
  }

  const pictures = [];
  const missing = [];
  for (const asset of tables.media_assets ?? []) {
    const kept = KEPT.exec(asset.url ?? '');
    if (!kept || pictures.some((p) => p.url === asset.url)) continue;
    const got = await read(kept[1]).catch(() => null);
    const bytes = got?.bytes;
    if (!bytes) { missing.push(asset.url); continue; }
    const file = `pictures/${kept[1]}`;
    files.push({ name: file, data: bytes, store: true });
    pictures.push({ url: asset.url, file });
  }

  const document = {
    format: EXPORT_FORMAT,
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    universe,
    tables,
    pictures,
    missingPictures: missing,
  };
  const readme = [
    `${universe.title || 'A universe'}, exported from Contesora on ${now.toISOString().slice(0, 10)}.`,
    '',
    'universe.json holds every record in the universe, grouped by kind, and says',
    'which file under pictures/ each kept picture address refers to.',
    missing.length ? `${missing.length} picture(s) could not be read from storage and are listed under missingPictures.` : '',
  ].filter((line, i, all) => line || i < all.length - 1).join('\n');
  return {
    title: universe.title,
    bytes: zip([
      { name: 'README.txt', data: `${readme}\n` },
      { name: 'universe.json', data: `${JSON.stringify(document, null, 2)}\n` },
      ...files,
    ], { now }),
  };
}
