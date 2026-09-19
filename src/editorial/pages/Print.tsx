import { useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faPrint } from '@fortawesome/free-solid-svg-icons';
import { editorialApi, type DerivativeWork, type WorkPage } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import PageCanvas from '../components/PageCanvas';
import { designFor, PAGE_FORMATS } from '../pageDesign';
import { toParagraphs } from '../readerText';
import { isPlated } from '../workFormats';
import { readerPath } from '../paths';
import { readingOrder } from '../workTree';
import {
  PRINT_DEFAULTS, PRINT_SIZES, printBlocks, printOptionsFrom, printOptionsQuery, type PrintOptions,
} from '../printLayout';

const STORED = 'reader.print';
const stored = (): PrintOptions => {
  try { return printOptionsFrom(window.localStorage.getItem(STORED) ?? ''); } catch { return PRINT_DEFAULTS; }
};

/** The room inside the margins, top to bottom: what a plate given the page can fill. */
const INNER_HEIGHT = { landscape: '7.3in', portrait: '9.8in' } as const;

type Chapter = { work: DerivativeWork; pages: WorkPage[] };

/**
 * A chapter, or the story it is part of, set out for paper.
 *
 * The reader is for a screen: one column, its own themes, a header that
 * follows you down. A page for the printer is a different thing, and the
 * choices that matter there -- which way up the paper is, how many columns,
 * whether a plate takes a page of its own or sits in a column, how big the
 * type -- are made here, where the preview shows the width and columns of
 * the page. The printer sets where the pages break. The choices are kept for
 * the next print and are in the address, so a print set up once can be
 * opened again the same way.
 */
export default function Print() {
  const { id: universeId = '', workId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const options = useMemo(() => printOptionsFrom(location.search, stored()), [location.search]);
  const choose = (patch: Partial<PrintOptions>) => {
    const next = { ...options, ...patch };
    try { window.localStorage.setItem(STORED, `?${printOptionsQuery(next)}`); } catch { /* private window */ }
    navigate({ search: `?${printOptionsQuery(next)}` }, { replace: true });
  };

  const work = useAsync((signal) => editorialApi.getWork(workId, signal), [workId]);
  const tree = useAsync((signal) => editorialApi.listWorkTree(universeId, signal), [universeId]);
  const order = useMemo(
    () => (tree.data ? readingOrder(tree.data.works, workId) : null), [tree.data, workId],
  );
  const inStory = Boolean(order && order.pages.length > 1);
  const plated = isPlated(work.data?.type);
  // Which chapters go to paper: this one, or every written one of the story.
  const chapterIds = options.scope === 'story' && order && inStory
    ? order.pages.filter((p) => p.words > 0).map((p) => p.id)
    : [workId];
  const settled = work.status === 'ready' && tree.status !== 'loading';
  const chapters = useAsync<Chapter[] | null>(
    async (signal) => (settled ? Promise.all(chapterIds.map(async (id) => ({
      work: await editorialApi.getWork(id, signal),
      pages: plated ? (await editorialApi.listWorkPages(id, signal)).pages : [],
    }))) : null),
    [settled, chapterIds.join(','), plated],
  );
  const pictures = useAsync(
    (signal) => (plated ? editorialApi.listMedia(universeId, signal) : Promise.resolve([])),
    [universeId, plated],
  );
  const drawnFor = (panelId: string) => (pictures.data ?? [])
    .filter((a) => a.subject?.type === 'panel' && String(a.subject.id) === panelId);

  // The tab is named for what is being printed; it is what the printer's
  // dialog and the saved PDF are called.
  useEffect(() => {
    const was = document.title;
    const name = options.scope === 'story' && order && inStory ? order.story.title : work.data?.title;
    if (name) document.title = name;
    return () => { document.title = was; };
  }, [options.scope, order, inStory, work.data?.title]);

  const frame = (children: React.ReactNode) => (
    <Surface name="print">
      <div
        className={`editorial-app editorial-print editorial-print--${options.paper} editorial-print--cols-${options.columns}`}
        style={{ ['--print-size' as string]: `${options.size}pt`, ['--print-inner-height' as string]: INNER_HEIGHT[options.paper] }}
      >
        <style>{`@page { size: letter ${options.paper}; margin: 0.6in; }`}</style>
        {children}
      </div>
    </Surface>
  );

  if (work.status === 'loading') return frame(<LoadingState label="Setting the page…" />);
  if (work.status === 'error') {
    return frame(<ErrorState title="Could not open this work" error={work.error} onRetry={work.retry} />);
  }

  // A plate's note is not printed: it is the author's note of what the plate
  // shows, and on paper it would tell the chapter before it is read.
  const plate = (page: WorkPage, full: boolean, opening = false) => {
    const design = designFor(page.design);
    return (
      <figure
        key={page.id}
        className={`editorial-print__plate editorial-print__plate--${full ? 'page' : 'column'}${opening ? ' editorial-print__plate--opening' : ''}`}
        // As tall as its room allows and no wider than its column: a plate in a
        // single column is the width of the page, which is taller than the page.
        style={{ width: `min(100%, calc(var(--print-plate-height) * ${PAGE_FORMATS[design.format].ratio}))` }}
      >
        <PageCanvas page={page} design={design} pictures={drawnFor} preview />
      </figure>
    );
  };

  const choice = <T extends string | number>(
    label: string, value: T, choices: Array<[T, string]>, pick: (v: T) => void,
  ) => (
    <div className="editorial-print__choice" role="group" aria-label={label}>
      <span className="editorial-print__choice-label">{label}</span>
      <div className="editorial-reader-typography-panel__btn-group">
        {choices.map(([v, name]) => (
          <button
            key={String(v)}
            type="button"
            className="editorial-button editorial-button--toggle"
            aria-pressed={value === v}
            onClick={() => pick(v)}
          >
            {name}
          </button>
        ))}
      </div>
    </div>
  );

  return frame(
    <>
      <header className="editorial-print__options">
        <Link
          className="editorial-button editorial-button--icon editorial-reader-header__back-btn"
          to={readerPath(universeId, workId)}
          aria-label="Back to reading"
        >
          <FontAwesomeIcon icon={faArrowLeft} aria-hidden="true" />
        </Link>
        {inStory && choice('Print', options.scope, [['chapter', 'This chapter'], ['story', 'The whole story']], (scope) => choose({ scope }))}
        {choice('Paper', options.paper, [['landscape', 'Landscape'], ['portrait', 'Portrait']], (paper) => choose({ paper }))}
        {choice('Columns', options.columns, [[1, 'One'], [2, 'Two']], (columns) => choose({ columns }))}
        {plated && choice('Pictures', options.plates, [['page', 'Full page'], ['column', 'In a column']], (plates) => choose({ plates }))}
        {choice('Type', options.size, PRINT_SIZES.map((s) => [s, `${s} pt`]), (size) => choose({ size }))}
        <button
          type="button"
          className="editorial-button editorial-button--secondary editorial-print__go"
          onClick={() => window.print()}
          disabled={chapters.status !== 'ready' || !chapters.data}
        >
          <FontAwesomeIcon icon={faPrint} aria-hidden="true" />
          {' Print'}
        </button>
        <p className="editorial-print__hint">
          Letter paper. The preview shows the width of the page and its columns; the printer sets where the pages break.
        </p>
      </header>

      {chapters.status === 'error' ? (
        <ErrorState title="Could not gather the chapters" error={chapters.error} onRetry={chapters.retry} />
      ) : !chapters.data ? (
        <LoadingState label="Gathering the chapters…" />
      ) : (
        <div className="editorial-print__sheet" lang="en">
          {options.scope === 'story' && order && inStory && (
            <header className="editorial-print__title-page">
              <h1 className="editorial-print__story-title">{order.story.title}</h1>
              <ol className="editorial-print__contents">
                {chapters.data.map((c) => <li key={c.work.id}>{c.work.title}</li>)}
              </ol>
            </header>
          )}
          {chapters.data.map((c) => {
            const paragraphs = toParagraphs(c.work.content ?? '');
            return (
              <section className="editorial-print__chapter" key={c.work.id}>
                <h2 className="editorial-print__chapter-title">{c.work.title}</h2>
                {paragraphs.length === 0 && <p>This chapter has no prose yet.</p>}
                {printBlocks(paragraphs, c.pages, options.plates).map((block, i) => (
                  // A plate that opens the chapter shares the first page with the title.
                  block.kind === 'plate' ? plate(block.page, true, i === 0) : (
                    // A run of columns is where it falls; the prose only grows forward.
                    <div className="editorial-print__columns" key={`columns-${i}`}>
                      {block.items.map((item) => (item.kind === 'plate'
                        ? plate(item.page, false)
                        : <p key={item.paragraph.index}>{item.paragraph.text}</p>))}
                    </div>
                  )
                ))}
              </section>
            );
          })}
        </div>
      )}
    </>,
  );
}
