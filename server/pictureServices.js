/**
 * Where pictures come from, and the one way anything draws them
 * (docs/desk-pictures-plan.md).
 *
 * Every drawing request -- a portrait, a place, a map, an event, a group, a
 * creature, a technology, a panel -- finds its source here and draws through
 * here, so a new service is added once and every kind of picture gets it.
 *
 * A source is the universe's own default image source (a row in
 * image_sources), else the one chosen in Contesora Desk. The Desk's choice
 * belongs to that computer: Desk hands it to its server in
 * CONTESORA_DESK_PICTURES, and it is never written to the database, which the
 * site and the workstation share and whose servers cannot use a key kept in
 * this Mac's Keychain.
 */
import { env } from './env.js';
import { generateWithComfy } from './imageAgent.js';
import { isDesk } from './profile.js';

export const parseSourceOptions = (options) => (typeof options === 'string' ? JSON.parse(options) : (options ?? {}));

/**
 * The picture service chosen in Desk settings, as a source, or null.
 *
 *   CONTESORA_DESK_PICTURES={"kind":"comfyui","endpoint":"http://...","model":"...","options":{...}}
 *
 * A hosted service's key is in CONTESORA_PICTURES_KEY, put there by Desk from
 * the Keychain, and named rather than carried, as a universe's source names
 * its own.
 */
export function deskPictureSource() {
  const raw = env('DESK_PICTURES');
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
    credential_env: chosen.kind === 'comfyui' ? '' : 'CONTESORA_PICTURES_KEY',
    options: chosen.options ?? {},
    fromDesk: true,
  };
}

/** What a request says when there is nothing to draw with. */
export const noPictureSource = () => (isDesk()
  ? 'No picture service is chosen: choose one in Desk settings, or give this universe an image source.'
  : 'no image source is configured for this universe');

/**
 * The source a request draws with: the one it names, else the universe's
 * default, else the Desk's choice. Null when there is none. Given the
 * database, so the prompt builders that use it stay free of one.
 */
export async function findPictureSource(database, projectId, sourceId) {
  if (sourceId === 'desk') return deskPictureSource();
  if (sourceId) return (await database.get('SELECT * FROM image_sources WHERE id = ? AND project_id = ?', sourceId, projectId)) ?? null;
  const own = await database.get(
    'SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1',
    projectId,
  );
  return own ?? deskPictureSource();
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
    default:
      throw new Error(`${source.kind} pictures are not wired up yet`);
  }
}
