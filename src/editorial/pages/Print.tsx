import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faPrint } from '@fortawesome/free-solid-svg-icons';
import { editorialApi, type DerivativeWork, type WorkPage } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import PageCanvas from '../components/PageCanvas';
import { designFor, pageRatio } from '../pageDesign';
import { toParagraphs } from '../readerText';
import { isPlated } from '../workFormats';
import { readerPath } from '../paths';
import { readingOrder } from '../workTree';
import {
  PRINT_DEFAULTS, PRINT_SIZES, printBlocks, printOptionsFrom, printOptionsQuery, type PrintItem, type PrintOptions,
} from '../printLayout';
import { itemKey, paginate, titleKey, type Sheet } from '../printPages';

const STORED = 'reader.print';
const stored = (): PrintOptions => {
  try { return printOptionsFrom(window.localStorage.getItem(STORED) ?? ''); } catch { return PRINT_DEFAULTS; }
};

/** Letter paper, in CSS pixels: 96 to the inch. */
const PX = 96;
const PAPER = { landscape: { width: 11 * PX, height: 8.5 * PX }, portrait: { width: 8.5 * PX, height: 11 * PX } } as const;
const MARGIN = 0.6 * PX;
const GAP = 0.4 * PX;
/** What a plate leaves of its page, above and below, so nothing of it spills. */
const PLATE_SLACK = 0.25 * PX;

type Chapter = { work: DerivativeWork; pages: WorkPage[] };

/**
 * A chapter, or the story it is part of, set out on sheets of paper.
 *
 * The reader is for a screen: one column, its own themes, a header that
 * follows you down. Paper is a different thing, and the choices that matter
 * there -- which way up the sheet is, how many columns, whether a plate
 * takes a sheet of its own or sits in a column, how big the type -- are
 * made here, over a preview that is the sheets themselves: each one the
 * size of the paper, turned the way the paper is turned, filled the way
 * the printer will fill it. Every paragraph is measured at its printed
 * width and the sheets are filled from those measurements, and it is these
 * sheets that print. The choices are kept for the next print and are in
 * the address, so a print set up once can be opened again the same way.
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
  const wholeStory = options.scope === 'story' && Boolean(order) && inStory;
  // Which chapters go to paper: this one, or every written one of the story.
  const chapterIds = wholeStory && order ? order.pages.filter((p) => p.words > 0).map((p) => p.id) : [workId];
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
    const name = wholeStory && order ? order.story.title : work.data?.title;
    if (name) document.title = name;
    return () => { document.title = was; };
  }, [wholeStory, order, work.data?.title]);

  const paper = PAPER[options.paper];
  const innerWidth = paper.width - 2 * MARGIN;
  const innerHeight = paper.height - 2 * MARGIN;
  const columnWidth = (innerWidth - GAP * (options.columns - 1)) / options.columns;

  const set = useMemo(() => (chapters.data ?? []).map((c) => ({
    id: c.work.id,
    title: c.work.title,
    blocks: printBlocks(toParagraphs(c.work.content ?? ''), c.pages, options.plates),
  })), [chapters.data, options.plates]);

  /**
   * Every paragraph, plate and title, set once out of sight at the width it
   * will print at, and measured. The sheets are filled from these heights.
   * Measured again whenever the type, the columns or the paper change,
   * since each changes how tall a paragraph is.
   */
  const measure = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState<{ of: Record<string, number>; for: string } | null>(null);
  const measureKey = `${options.paper}/${options.columns}/${options.size}/${options.plates}/${set.map((c) => c.id).join(',')}/${chapters.data ? 'ready' : ''}`;
  useLayoutEffect(() => {
    let live = true;
    const read = () => {
      if (!live || !measure.current) return;
      const of: Record<string, number> = {};
      measure.current.querySelectorAll<HTMLElement>('[data-measure]').forEach((el) => {
        of[el.dataset.measure!] = el.getBoundingClientRect().height;
      });
      setHeights({ of, for: measureKey });
    };
    // The type may still be arriving; measured in a fallback face, a
    // paragraph is the wrong height and the sheets fill wrong.
    if (document.fonts?.status === 'loaded') read(); else document.fonts?.ready.then(read);
    return () => { live = false; };
  }, [measureKey]);

  const sheets = useMemo<Sheet[] | null>(() => {
    if (!chapters.data || !heights || heights.for !== measureKey) return null;
    return paginate(set, (key) => heights.of[key] ?? 0, { columns: options.columns, innerHeight, titlePage: wholeStory });
  }, [chapters.data, heights, measureKey, set, options.columns, innerHeight, wholeStory]);

  // On a screen narrower than the sheet, the sheets are shown smaller, whole.
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const fit = () => setZoom(Math.min(1, (window.innerWidth - 32) / paper.width));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [paper.width]);

  const frame = (children: ReactNode) => (
    <Surface name="print">
      <div
        className="editorial-app editorial-print"
        style={{ ['--print-size' as string]: `${options.size}pt` }}
      >
        <style>{`@page { size: letter ${options.paper}; margin: 0; }`}</style>
        {children}
      </div>
    </Surface>
  );

  if (work.status === 'loading') return frame(<LoadingState label="Setting the page…" />);
  if (work.status === 'error') {
    return frame(<ErrorState title="Could not open this work" error={work.error} onRetry={work.retry} />);
  }

  const titleOf = (chapter: string) => set.find((c) => c.id === chapter)?.title ?? '';
  const titleHeight = (chapter: string) => heights?.of[titleKey(chapter)] ?? 0;

  /**
   * A plate, sized to the room it has: a full-page plate to the sheet, less
   * the title when it shares the sheet; a column plate to its column, and
   * never taller than a sheet less room for a line above and below.
   */
  const plate = (page: WorkPage, chapter: string, full: boolean, withTitle = false) => {
    const design = designFor(page.design, { plated: true });
    const ratio = pageRatio(design, page.panels[0] ? drawnFor(page.panels[0].id)[0] : null);
    const room = full
      ? innerHeight - (withTitle ? titleHeight(chapter) : 0) - PLATE_SLACK
      : innerHeight - 1.5 * PX;
    const width = Math.min(full ? innerWidth : columnWidth, room * ratio);
    return (
      <figure key={page.id} className={`editorial-print__plate editorial-print__plate--${full ? 'page' : 'column'}`} style={{ width }}>
        <PageCanvas page={page} design={design} pictures={drawnFor} preview />
      </figure>
    );
  };
  const item = (chapter: string, it: PrintItem) => (it.kind === 'plate'
    ? plate(it.page, chapter, false)
    : <p key={it.paragraph.index}>{it.paragraph.text}</p>);
  const chapterTitle = (chapter: string) => <h2 className="editorial-print__chapter-title">{titleOf(chapter)}</h2>;

  const sheetStyle: CSSProperties = { width: paper.width, height: paper.height, padding: MARGIN };
  const sheet = (s: Sheet, n: number, last: boolean) => {
    const folio = s.kind === 'title' ? null : <span className="editorial-print__folio">{n}</span>;
    const cls = `editorial-print__sheet${last ? ' editorial-print__sheet--last' : ''}`;
    if (s.kind === 'title') {
      return (
        <section key={n} className={`${cls} editorial-print__sheet--title`} style={sheetStyle}>
          <h1 className="editorial-print__story-title">{order!.story.title}</h1>
          <ol className="editorial-print__contents">
            {set.map((c) => <li key={c.id}>{c.title}</li>)}
          </ol>
        </section>
      );
    }
    if (s.kind === 'plate') {
      return (
        <section key={n} className={`${cls} editorial-print__sheet--plate`} style={sheetStyle}>
          {s.withTitle && chapterTitle(s.chapter)}
          <div className="editorial-print__plate-room">{plate(s.page, s.chapter, true, s.withTitle)}</div>
          {folio}
        </section>
      );
    }
    return (
      <section key={n} className={cls} style={sheetStyle}>
        {s.withTitle && chapterTitle(s.chapter)}
        <div className="editorial-print__columns" style={{ gap: GAP }}>
          {s.columns.map((column, c) => (
            <div key={c} className="editorial-print__column" style={{ width: columnWidth }}>
              {column.map((it) => item(s.chapter, it))}
            </div>
          ))}
        </div>
        {folio}
      </section>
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
          disabled={!sheets}
        >
          <FontAwesomeIcon icon={faPrint} aria-hidden="true" />
          {' Print'}
        </button>
        <p className="editorial-print__hint">
          {sheets
            ? `Letter paper, ${sheets.length === 1 ? 'one sheet' : `${sheets.length} sheets`}, as they will print.`
            : 'Letter paper. Setting the sheets…'}
        </p>
      </header>

      {chapters.status === 'error' ? (
        <ErrorState title="Could not gather the chapters" error={chapters.error} onRetry={chapters.retry} />
      ) : !chapters.data ? (
        <LoadingState label="Gathering the chapters…" />
      ) : (
        <>
          {/* Out of sight: everything once, at its printed width, to measure. */}
          <div className="editorial-print__measure editorial-print__paper" ref={measure} aria-hidden="true" lang="en">
            {set.map((c) => (
              <div key={c.id}>
                <div className="editorial-print__measured" data-measure={titleKey(c.id)} style={{ width: innerWidth }}>
                  {chapterTitle(c.id)}
                </div>
                <div style={{ width: columnWidth }}>
                  {c.blocks.flatMap((b) => (b.kind === 'columns' ? b.items : [])).map((it) => (
                    <div key={itemKey(c.id, it)} className="editorial-print__measured" data-measure={itemKey(c.id, it)}>
                      {item(c.id, it)}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {sheets && (
            <div className="editorial-print__sheets editorial-print__paper" style={{ zoom }} lang="en">
              {sheets.map((s, n) => sheet(s, n + 1, n === sheets.length - 1))}
            </div>
          )}
        </>
      )}
    </>,
  );
}
