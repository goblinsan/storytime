import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronLeft, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { editorialApi, type MediaAsset, type WorkPage } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import PageCanvas from './PageCanvas';
import { designFor, isCover, pageRatio } from '../pageDesign';
import { bookLeaves, facing, halfStyle, openingOf, openingRatio, type Leaf } from '../printBook';
import { boardPath } from '../paths';
import type { ReadingOrder } from '../workTree';

/**
 * A picture book read as a book: its pages facing each other, two at a
 * time, turned with the arrows or the keyboard. The pages of every part
 * of the story are gathered in reading order and opened at the part the
 * reader came in on. The words are on the pages, so nothing else is shown.
 */
export default function BookReader({ universeId, workId, order, drawnFor }: {
  universeId: string; workId: string; order: ReadingOrder;
  drawnFor: (panelId: string) => MediaAsset[];
}) {
  const partIds = order.pages.map((p) => p.id).join(',');
  const gathered = useAsync(async (signal) => {
    const parts = await Promise.all(order.pages.map(async (part) => ({
      id: part.id, title: part.title, pages: (await editorialApi.listWorkPages(part.id, signal)).pages,
    })));
    // The cover is the story's own page; a work that stands alone keeps its cover among its pages.
    const own = order.story.id === workId || order.pages.some((p) => p.id === order.story.id)
      ? [] : (await editorialApi.listWorkPages(order.story.id, signal)).pages;
    return { parts, own };
  }, [partIds, order.story.id]);

  const book = useMemo(() => {
    if (!gathered.data) return null;
    const { parts, own } = gathered.data;
    const byPage = new Map<string, { id: string; title: string }>();
    const pages: WorkPage[] = [];
    for (const part of parts) {
      const sorted = [...part.pages].sort((a, b) => (a.afterParagraph ?? Infinity) - (b.afterParagraph ?? Infinity) || a.pageNumber - b.pageNumber);
      for (const page of sorted) { byPage.set(page.id, part); pages.push(page); }
    }
    const cover = [...own, ...pages].find((p) => isCover(p.design)) ?? null;
    const leaves = bookLeaves(cover, pages);
    return { leaves, openings: facing(leaves.length), byPage };
  }, [gathered.data]);

  // Opened at the part the reader came in on; the cover when it has no pages.
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!book) return;
    const first = book.leaves.findIndex((l) => l && book.byPage.get(l.page.id)?.id === workId);
    setAt(first >= 0 ? openingOf(first + 1) : 0);
  }, [book, workId]);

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

  if (gathered.status === 'error') return <ErrorState title="Could not gather the pages" error={gathered.error} onRetry={gathered.retry} />;
  if (!book) return <LoadingState label="Gathering the pages…" />;

  const ratioOf = (l: Leaf) => pageRatio(designFor(l.page.design, { plated: true, book: true }), l.page.panels[0] ? drawnFor(l.page.panels[0].id)[0] : null);
  const [left, right] = book.openings[at] ?? [0, 0];
  const leftLeaf = left ? book.leaves[left - 1] : null;
  const rightLeaf = right ? book.leaves[right - 1] : null;
  // The opening is the shape of what is on it; each leaf is half of that.
  const opening = openingRatio(leftLeaf ? { ratio: ratioOf(leftLeaf), half: leftLeaf.half } : null, rightLeaf ? { ratio: ratioOf(rightLeaf), half: rightLeaf.half } : null);
  const leafRatio = opening / 2;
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
  const parts = [...new Set(shown.map((l) => book.byPage.get(l.page.id)).filter(Boolean))] as { id: string; title: string }[];
  const numbers = [left, right].filter(Boolean);
  return (
    <div className="editorial-book" aria-label="The book, open">
      <div className="editorial-book__spread" style={{ ['--opening-ratio' as string]: opening }}>
        {leaf(leftLeaf, 'left')}
        {leaf(rightLeaf, 'right')}
      </div>
      <div className="editorial-book__nav">
        <button type="button" className="editorial-button editorial-button--icon" aria-label="Previous pages" title="Previous pages (←)" disabled={at === 0} onClick={() => turn(-1)}>
          <FontAwesomeIcon icon={faChevronLeft} aria-hidden="true" />
        </button>
        <p className="editorial-book__caption">
          {book.leaves.length === 0 ? 'No pages yet. Make them in the studio.'
            : `${numbers.length === 2 ? `Pages ${numbers[0]} and ${numbers[1]}` : `Page ${numbers[0]}`} of ${book.leaves.length}`}
          {parts.map((part) => (
            <span key={part.id}>
              {' · '}
              {part.title}
              {' '}
              <Link className="editorial-link" to={boardPath(universeId, part.id)}>studio</Link>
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
