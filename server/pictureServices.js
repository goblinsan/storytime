/**
 * Where pictures come from, and the one way anything draws them
 * (docs/desk-pictures-plan.md).
 *
 * Every drawing request -- a portrait, a place, a map, an event, a group, a
 * creature, a technology, a panel -- finds its source here and draws through
 * here, so a new service is added once and every kind of picture gets it.
 *
 * A source is the one chosen in Contesora Desk, for every universe ("yes,
 * Desk's choice apply for image generation service to every universe", the
 * operator, 2026-10-19), else the universe's own default image source (a row
 * in image_sources). The Desk's choice belongs to that computer: Desk hands it
 * to its server (CONTESORA_DESK_PICTURES, or the file it names), and it is
 * never written to the database, which the site and the workstation share and
 * whose servers cannot use a key kept in this Mac's Keychain.
 */
import { readFileSync } from 'node:fs';
import { cannotDraw, codexReady, drawWithCodex, pictureRequest } from './codexDraw.js';
import { env } from './env.js';
import { generateWithComfy } from './imageAgent.js';
import { keepBytes } from './mediaStore.js';
import { isDesk } from './profile.js';

export const parseSourceOptions = (options) => (typeof options === 'string' ? JSON.parse(options) : (options ?? {}));

/**
 * The picture service chosen in Desk settings, as a source, or null: given
 * outright, or in the file Desk names (CONTESORA_DESK_PICTURES_FILE), which
 * Desk rewrites when the choice changes.
 *
 *   CONTESORA_DESK_PICTURES={"kind":"comfyui","endpoint":"http://...","model":"...","options":{...}}
 *   CONTESORA_DESK_PICTURES={"kind":"codex","label":"ChatGPT, through Codex"}
 *
 * Codex needs no key: it draws with the author's own ChatGPT sign-in
 * (server/codexDraw.js), whatever agent answers.
 *
 * A hosted service's key is in CONTESORA_PICTURES_KEY, put there by Desk from
 * the Keychain, and named rather than carried, as a universe's source names
 * its own.
 */
export function deskPictureSource() {
  // Desk writes its choice to a file it names, read each time, so a new choice needs no restart.
  const file = env('DESK_PICTURES_FILE');
  let raw = env('DESK_PICTURES');
  if (!raw && file) {
    try { raw = readFileSync(file, 'utf8'); } catch { raw = null; }
  }
  if (!raw) return null;
  let chosen;
  try {
    chosen = JSON.parse(raw);
  } catch {
    console.warn('pictures: CONTESORA_DESK_PICTURES is not JSON; no Desk picture service');
    return null;
  }
  if (!chosen?.kind) return null;
  return {
    id: 'desk',
    label: chosen.label || 'Chosen in Desk',
    kind: chosen.kind,
    endpoint: chosen.endpoint ?? '',
    model: chosen.model ?? '',
    credential_env: chosen.kind === 'comfyui' || chosen.kind === 'codex' ? '' : 'CONTESORA_PICTURES_KEY',
    options: chosen.options ?? {},
    fromDesk: true,
  };
}

/** What a request says when there is nothing to draw with. */
export const noPictureSource = () => (isDesk()
  ? 'No picture service is chosen: choose one in Desk settings, or give this universe an image source.'
  : 'no image source is configured for this universe');

/**
 * The source a request draws with: the one it names, else the Desk's choice,
 * which applies to every universe, else the universe's own default. Null when
 * there is none. Given the database, so the prompt builders that use it stay
 * free of one.
 */
export async function findPictureSource(database, projectId, sourceId) {
  if (sourceId === 'desk') return deskPictureSource();
  if (sourceId) return (await database.get('SELECT * FROM image_sources WHERE id = ? AND project_id = ?', sourceId, projectId)) ?? null;
  const desk = deskPictureSource();
  if (desk) return desk;
  return (await database.get(
    'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
    projectId,
  )) ?? null;
}

/**
 * Draw, and hand back the pictures' URLs, which the app shows as they are.
 *
 * `options` are the source's own (steps, sampler, batch...) with the request's
 * size laid over them. `negative` is what the picture must not have; a service
 * with no negative prompt is told it in words.
 */
export async function drawPictures(source, { positive, negative = '', options = {}, seed }) {
  if (!source) throw new Error(noPictureSource());
  switch (source.kind) {
    case 'comfyui':
      return generateWithComfy({ endpoint: source.endpoint, model: source.model, positive, negative, options, seed });
    case 'codex':
      return drawWithChatGPT({ positive, negative, options });
    default:
      throw new Error(`${source.kind} pictures are not wired up yet`);
  }
}

/**
 * One picture from the author's ChatGPT, through Codex, kept the moment it
 * arrives (it comes as bytes, not as a link), so the draft proposes a kept
 * picture and keeping it is only a lookup (server/mediaStore.js keepImage).
 */
async function drawWithChatGPT({ positive, negative, options }) {
  const ready = await codexReady();
  const why = cannotDraw(ready);
  if (why) throw new Error(`ChatGPT is chosen to make pictures. ${why}`);
  const drawn = await drawWithCodex(ready.here, pictureRequest({ positive, negative, options }));
  const urls = [];
  for (const picture of drawn) {
    const kept = await keepBytes(picture.bytes, picture.contentType);
    if (!kept.stored) throw new Error(`The picture ChatGPT drew could not be kept: ${kept.detail}`);
    urls.push(kept.url);
  }
  return urls;
}
