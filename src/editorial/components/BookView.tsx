import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronLeft, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import type { MediaAsset, WorkPage } from '../api';
import PageCanvas from './PageCanvas';
import { designFor, isCover, pageRatio } from '../pageDesign';
import { bookLeaves, facing, halfStyle, openingOf, openingRatio, type Leaf } from '../printBook';

/**
 * A picture book, open: its pages facing each other, two at a time, turned
 * with the arrows or the keyboard, from pages already gathered. The editor's
 * reader gathers them from the studio (BookReader); a published work brings
 * them in its frozen copy (PublicReader).
 */
export default function BookView({ parts, own, drawnFor, openAt, empty = 'No pages yet.', aboutPart }: {
  parts: { id: string; title: string; pages: WorkPage[] }[];
  /** The story's own pages, where its cover is, when the story is not itself a part. */
  own: WorkPage[];
  drawnFor: (panelId: string) => MediaAsset[];
  /** The part to open at; the cover when none. */
  openAt?: string;
  empty?: string;
  /** Something to show beside a part's title under the pages: the editor's link to its studio. */
  aboutPart?: (part: { id: string; title: string }) => ReactNode;
}) {
  const book = useMemo(() => {
    const byPage = new Map<string, { id: string; title: string }>();
    const pages: WorkPage[] = [];
    for (const part of parts) {
      const sorted = [...part.pages].sort((a, b) => (a.afterParagraph ?? Infinity) - (b.afterParagraph ?? Infinity) || a.pageNumber - b.pageNumber);
      for (const page of sorted) { byPage.set(page.id, part); pages.push(page); }
    }
    const cover = [...own, ...pages].find((p) => isCover(p.design)) ?? null;
    const leaves = bookLeaves(cover, pages);
    return { leaves, openings: facing(leaves.length), byPage };
  }, [parts, own]);

  // Opened at the part the reader came in on; the cover when it has no pages.
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!book) return;
    const first = openAt ? book.leaves.findIndex((l) => l && book.byPage.get(l.page.id)?.id === openAt) : -1;
    setAt(first >= 0 ? openingOf(first + 1) : 0);
  }, [book, openAt]);

  const last = book ? book.openings.length - 1 : 0;
  const turn = (by: number) => setAt((n) => Math.min(last, Math.max(0, n + by)));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); turn(1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); turn(-1); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last]);


  const ratioOf = (l: Leaf) => pageRatio(designFor(l.page.design, { plated: true, book: true }), l.page.panels[0] ? drawnFor(l.page.panels[0].id)[0] : null);
  const [left, right] = book.openings[at] ?? [0, 0];
  const leftLeaf = left ? book.leaves[left - 1] : null;
  const rightLeaf = right ? book.leaves[right - 1] : null;
  // The opening is the shape of what is on it; each leaf is half of that.
  const opening = openingRatio(leftLeaf ? { ratio: ratioOf(leftLeaf), half: leftLeaf.half } : null, rightLeaf ? { ratio: ratioOf(rightLeaf), half: rightLeaf.half } : null);
  const leafRatio = opening / 2;
  // A page with nothing facing it -- the cover, a last page alone -- is shown
  // by itself on screen rather than beside an empty page, as paper would be.
  const alone = (leftLeaf && !rightLeaf) || (!leftLeaf && rightLeaf) ? (leftLeaf ?? rightLeaf) : null;
  const single = Boolean(alone && !alone.half);
  const leaf = (l: Leaf | null, key: string) => {
    if (!l) return <div key={key} className="editorial-book__leaf editorial-book__leaf--blank" />;
    const design = designFor(l.page.design, { plated: true, book: true });
    const ratio = ratioOf(l);
    const canvas = <PageCanvas page={l.page} design={design} pictures={drawnFor} preview />;
    return (
      <div key={key} className="editorial-book__leaf">
        {l.half
          ? <div className="editorial-book__half" style={halfStyle(ratio, l.half, 100, leafRatio)}>{canvas}</div>
          : <div className="editorial-book__fit" style={{ width: `${Math.min(100, (ratio / leafRatio) * 100)}%` }}>{canvas}</div>}
      </div>
    );
  };
  const shown = [left, right].filter(Boolean).map((k) => book.leaves[k - 1]).filter((l): l is Leaf => Boolean(l));
  const showing = [...new Set(shown.map((l) => book.byPage.get(l.page.id)).filter(Boolean))] as { id: string; title: string }[];
  const numbers = [left, right].filter(Boolean);
  return (
    <div className="editorial-book" aria-label="The book, open">
      {single ? (
        <div className="editorial-book__spread editorial-book__spread--single" style={{ ['--opening-ratio' as string]: leafRatio }}>
          {leaf(alone, 'alone')}
        </div>
      ) : (
        <div className="editorial-book__spread" style={{ ['--opening-ratio' as string]: opening }}>
          {leaf(leftLeaf, 'left')}
          {leaf(rightLeaf, 'right')}
        </div>
      )}
      <div className="editorial-book__nav">
        <button type="button" className="editorial-button editorial-button--icon" aria-label="Previous pages" title="Previous pages (←)" disabled={at === 0} onClick={() => turn(-1)}>
          <FontAwesomeIcon icon={faChevronLeft} aria-hidden="true" />
        </button>
        <p className="editorial-book__caption">
          {book.leaves.length === 0 ? empty
            : `${numbers.length === 2 ? `Pages ${numbers[0]} and ${numbers[1]}` : `Page ${numbers[0]}`} of ${book.leaves.length}`}
          {showing.map((part) => (
            <span key={part.id}>
              {' · '}
              {part.title}
              {aboutPart && <>{' '}{aboutPart(part)}</>}
            </span>
          ))}
        </p>
        <button type="button" className="editorial-button editorial-button--icon" aria-label="Next pages" title="Next pages (→)" disabled={at >= last} onClick={() => turn(1)}>
          <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
