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
