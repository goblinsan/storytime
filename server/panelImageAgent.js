/**
 * A picture of one panel.
 *
 * A panel already says what a picture prompt wants said: what is in the frame,
 * how it is framed, and what is happening in it. So the prompt is the panel,
 * in the work's own style, with the framing led rather than buried -- a comic
 * panel drawn as a portrait is a portrait, not a panel.
 */
export const PANEL_SIZE = { width: 1216, height: 832 };

const said = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

export function buildPanelImagePrompt({ panel, page, style, note }) {
  const framing = said(panel?.framing);
  const positive = [
    style?.trim(),
    'a single comic panel,',
    framing ? `${framing.toLowerCase()} shot,` : '',
    said(panel?.description),
    said(page?.note) ? `The page: ${said(page.note)}` : '',
    note?.trim() ? `Emphasise: ${note.trim()}` : '',
  ].filter(Boolean).join(' ');

  return {
    positive: positive.slice(0, 1800),
    // Speech is lettered afterwards, never drawn in: a model asked for words
    // returns shapes that look like words and cannot be read or corrected.
    negative: 'speech bubble, caption box, lettering, text, watermark, signature, panel border, gutter',
  };
}

/** Full author overrides are used verbatim, including an intentionally empty negative prompt. */
export function validatePanelImageSettings(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Image settings must be an object.';
  if (typeof value.positive !== 'string' || !value.positive.trim() || value.positive.length > 12000) return 'Write a positive prompt of 1–12,000 characters.';
  if (typeof value.negative !== 'string' || value.negative.length > 12000) return 'Negative prompt must be text of at most 12,000 characters.';
  for (const key of ['width', 'height']) {
    if (!Number.isInteger(value[key]) || value[key] < 256 || value[key] > 2048 || value[key] % 8 !== 0) return 'Image dimensions must be multiples of 8 between 256 and 2048.';
  }
  if (!Number.isInteger(value.steps) || value.steps < 1 || value.steps > 100) return 'Steps must be between 1 and 100.';
  if (typeof value.cfg !== 'number' || !Number.isFinite(value.cfg) || value.cfg < 0 || value.cfg > 30) return 'Guidance must be between 0 and 30.';
  if (value.seed !== null && (!Number.isSafeInteger(value.seed) || value.seed < 0)) return 'Seed must be a nonnegative safe integer or blank for random.';
  return null;
}

/** Shared by the prompt preview and the generation handler so there is no hidden second prompt. */
export async function panelImageContext(db, projectId, panelId, sourceId) {
  const panel = await db.get(`
    SELECT p.*, g.note, g.page_number AS "pageNumber", g.design,
      w.id AS "chapterId", coalesce(top.id, w.id) AS "workId",
      coalesce(nullif(w.image_style, ''), top.image_style, '') AS style,
      coalesce(nullif(w.image_style_negative, ''), top.image_style_negative, '') AS negative
    FROM work_panels p JOIN work_pages g ON g.id = p.page_id
    JOIN derivative_works w ON w.id = g.work_id
    LEFT JOIN derivative_works top ON top.id = w.parent_id
    WHERE p.id = ? AND w.project_id = ?
  `, panelId, projectId);
  if (!panel) throw new Error('That panel is not in this universe.');
  const source = sourceId
    ? await db.get('SELECT * FROM image_sources WHERE id = ? AND project_id = ?', sourceId, projectId)
    : await db.get('SELECT * FROM image_sources WHERE project_id = ? AND is_default ORDER BY updated_at DESC LIMIT 1', projectId);
  if (!source) throw new Error('Choose a default image source in universe settings first.');
  if (source.kind !== 'comfyui') throw new Error('Panel drawing currently needs a ComfyUI source.');
  const options = typeof source.options === 'string' ? JSON.parse(source.options) : source.options ?? {};
  const prompt = buildPanelImagePrompt({ panel, page: panel, style: panel.style });
  const settings = {
    positive: prompt.positive,
    negative: [prompt.negative, panel.negative].filter(Boolean).join(', '),
    width: options.width ?? PANEL_SIZE.width, height: options.height ?? PANEL_SIZE.height,
    steps: options.steps ?? 30, cfg: options.cfg ?? 5.5, seed: null,
  };
  return { panel, source, options, settings };
}

export function resolvePanelImageSettings(context, payload, randomSeed = () => Math.floor(Math.random() * 1e15)) {
  let settings;
  if (payload.imagePrompt !== undefined) {
    const error = validatePanelImageSettings(payload.imagePrompt);
    if (error) throw new Error(error);
    settings = { ...payload.imagePrompt };
  } else {
    const previous = payload.previous?.settings;
    settings = { ...(previous ?? context.settings) };
    // Legacy revision notes build on the last actual prompt instead of losing it.
    if (!previous && payload.previous?.prompt) settings.positive = payload.previous.prompt;
    if (payload.note?.trim()) settings.positive += ` Emphasise: ${payload.note.trim()}`;
  }
  settings.seed ??= randomSeed();
  return settings;
}
