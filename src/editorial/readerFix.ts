import { passageAnchor, type Paragraph } from './readerText';

/** The most of a passage that travels with a fix: enough to find it, not the chapter. */
const EXCERPT_MAX = 600;

/** A passage somebody selected in the reader, and where it is. */
export interface SelectedPassage {
  /** The paragraph it starts in, counting from zero as the anchors do. */
  paragraph: number;
  /** The words selected, trimmed, and cut short if they ran on. */
  excerpt: string;
}

/**
 * A selection as a passage of the prose, or null when it is empty or reaches
 * outside the prose.
 *
 * The paragraphs carry passage anchors; the ids given are the anchors of the
 * paragraphs the selection starts and ends in, or null where it starts or
 * ends somewhere else -- the chapter title, a plate's caption -- which is not
 * a passage to fix.
 */
export function passageOf(startId: string | null, endId: string | null, selected: string): SelectedPassage | null {
  const index = (id: string | null) => { const m = id && /^p(\d+)$/.exec(id); return m ? Number(m[1]) : null; };
  const start = index(startId);
  if (start === null || index(endId) === null) return null;
  const words = selected.replace(/\s+/g, ' ').trim();
  if (!words) return null;
  return {
    paragraph: start,
    excerpt: words.length > EXCERPT_MAX ? `${words.slice(0, EXCERPT_MAX).trimEnd()}…` : words,
  };
}

/** The passage selected on the page, read off the live selection. */
export function selectedPassage(selection: Selection | null, prose: HTMLElement | null): SelectedPassage | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0 || !prose) return null;
  const range = selection.getRangeAt(0);
  const anchorOf = (node: Node) => {
    const el = node instanceof Element ? node : node.parentElement;
    const p = el?.closest('p[id]');
    return p && prose.contains(p) ? p.id : null;
  };
  return passageOf(anchorOf(range.startContainer), anchorOf(range.endContainer), selection.toString());
}

/**
 * The brief a fix is filed with: which passage, what to do to it, and that
 * nothing else moves. The revision comes back as the whole part, so the
 * agent is told twice to leave the rest alone.
 */
export function fixBrief(passage: SelectedPassage, ask: string): string {
  const what = ask.trim() || 'Fix it: make it read more clearly, in the same voice.';
  return [
    `Fix one passage. In paragraph ${passage.paragraph + 1}, the passage that reads:`,
    `«${passage.excerpt}»`,
    what,
    'Change only that passage, and only as much of it as the fix needs. Every other sentence of the part stays exactly as it is.',
  ].join('\n');
}

/** The passage a filed fix was about, if it was filed from the reader. */
export const fixPassageOf = (payload: object): SelectedPassage | null => {
  const p = (payload as { passage?: Partial<SelectedPassage> }).passage;
  return p && typeof p.paragraph === 'number' && typeof p.excerpt === 'string' ? { paragraph: p.paragraph, excerpt: p.excerpt } : null;
};

/** Where a fix's paragraph is on the page, for a link to it. */
export const fixAnchor = (passage: SelectedPassage, paragraphs: Paragraph[]): string | null => (
  paragraphs.some((p) => p.index === passage.paragraph) ? `#${passageAnchor(passage.paragraph)}` : null
);
