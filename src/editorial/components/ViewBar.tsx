import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faChevronLeft, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { boardPath, printPath, readerPath, universeSectionPath } from '../paths';
import { hasPages } from '../workFormats';
import type { ReadingOrder } from '../workTree';

export type View = 'read' | 'studio' | 'print';

/**
 * One bar across the reader, the studio and the print view, with the same
 * controls in the same places: the way back to the works, the chapter
 * before and after and the list of them, the title, and the three views of
 * the same chapter -- Read, Studio, Print -- with the one you are in
 * marked. Each view puts its own few controls after those. Before this,
 * each view had a bar of its own and the buttons moved between them.
 */
export default function ViewBar({
  universeId, workId, title, type, order, view, printQuery = '', before, children, meta,
}: {
  universeId: string;
  workId: string;
  title: string;
  type?: string;
  order: ReadingOrder | null;
  view: View;
  /** The print view's own choices, carried when moving to it or between chapters in it. */
  printQuery?: string;
  /** Asked before leaving; false keeps the view (unsaved layout in the studio). */
  before?: () => boolean;
  /** A word or two beside the title. */
  meta?: ReactNode;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const inStory = Boolean(order && order.pages.length > 1);
  const chapters = inStory && order ? order.pages : [];
  const story = inStory && order ? order.story.id : workId;
  const to = (which: View, id: string) => (which === 'read' ? readerPath(universeId, id)
    : which === 'studio' ? boardPath(universeId, id) : printPath(universeId, id, printQuery));
  const guard = (e: { preventDefault: () => void }) => { if (before && !before()) e.preventDefault(); };
  const views: Array<[View, string]> = [['read', 'Read'], ...(hasPages(type) ? [['studio', 'Studio'] as [View, string]] : []), ['print', 'Print']];

  return (
    <header className="editorial-viewbar">
      <div className="editorial-viewbar__place">
        <Link
          className="editorial-button editorial-button--ghost editorial-viewbar__back"
          to={`${universeSectionPath(universeId, 'works')}?open=${encodeURIComponent(story)}`}
          aria-label="Back to the works, on this story"
          onClick={guard}
        >
          <FontAwesomeIcon icon={faArrowLeft} aria-hidden="true" />
          <span className="editorial-viewbar__word">Works</span>
        </Link>
        {inStory && order && (
          <nav className="editorial-viewbar__chapters" aria-label="Chapters">
            <Link
              className={`editorial-button editorial-button--icon${order.previous ? '' : ' editorial-viewbar__none'}`}
              to={order.previous ? to(view, order.previous.id) : '#'}
              aria-label={order.previous ? `Previous: ${order.previous.title}` : 'No previous chapter'}
              aria-disabled={!order.previous}
              title={order.previous?.title}
              onClick={(e) => { if (!order.previous) e.preventDefault(); else guard(e); }}
            >
              <FontAwesomeIcon icon={faChevronLeft} aria-hidden="true" />
            </Link>
            <select
              className="editorial-field__input editorial-viewbar__pick"
              aria-label="Chapter"
              value={workId}
              onChange={(e) => { if (!before || before()) navigate(to(view, e.target.value)); }}
            >
              {chapters.map((c) => (
                <option key={c.id} value={c.id} disabled={view !== 'studio' && c.words === 0}>
                  {`${c.partNumber != null ? `${c.partNumber}. ` : ''}${c.title}${c.words === 0 ? ' (not written yet)' : ''}`}
                </option>
              ))}
            </select>
            <Link
              className={`editorial-button editorial-button--icon${order.next ? '' : ' editorial-viewbar__none'}`}
              to={order.next ? to(view, order.next.id) : '#'}
              aria-label={order.next ? `Next: ${order.next.title}` : 'No next chapter'}
              aria-disabled={!order.next}
              title={order.next?.title}
              onClick={(e) => { if (!order.next) e.preventDefault(); else guard(e); }}
            >
              <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" />
            </Link>
          </nav>
        )}
      </div>
      <div className="editorial-viewbar__title">
        <span className="editorial-viewbar__name">{title}</span>
        {meta && <span className="editorial-viewbar__meta">{meta}</span>}
      </div>
      <div className="editorial-viewbar__right">
        <nav className="editorial-viewbar__views" aria-label="Views of this chapter">
          {views.map(([which, name]) => (
            <Link
              key={which}
              className={`editorial-link editorial-viewbar__view${which === view ? ' is-current' : ''}`}
              to={to(which, workId)}
              aria-current={which === view ? 'page' : undefined}
              onClick={(e) => { if (which === view) e.preventDefault(); else guard(e); }}
            >
              {name}
            </Link>
          ))}
        </nav>
        {children}
      </div>
    </header>
  );
}
