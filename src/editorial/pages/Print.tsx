import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faBookOpen, faCircleNotch, faFilePdf, faPrint } from '@fortawesome/free-solid-svg-icons';
import { API_BASE, editorialApi, type DerivativeWork, type WorkPage } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import ViewBar from '../components/ViewBar';
import Marked from '../components/Marked';
import PageCanvas from '../components/PageCanvas';
import { designFor, isCover, pageRatio } from '../pageDesign';
import { toParagraphs } from '../readerText';
import { isPlated } from '../workFormats';
import { readingOrder } from '../workTree';
import {
  plateModeFor, PRINT_DEFAULTS, PRINT_SIZES, printBlocks, printOptionsFrom, printOptionsQuery,
  type PrintItem, type PrintOptions, type PrintPlates,
} from '../printLayout';
import { itemKey, paginate, titleKey, type Band, type Sheet } from '../printPages';
import { impose } from '../printBooklet';
import { bookLeaves, facing, halfStyle, type Leaf } from '../printBook';

const STORED = 'reader.print';
const stored = (): PrintOptions => {
  try { return printOptionsFrom(window.localStorage.getItem(STORED) ?? ''); } catch { return PRINT_DEFAULTS; }
};

/** Letter paper, in CSS pixels: 96 to the inch. */
const PX = 96;
const PAPER = { landscape: { width: 11 * PX, height: 8.5 * PX }, portrait: { width: 8.5 * PX, height: 11 * PX } } as const;
/** A booklet's leaf: half a landscape letter sheet, upright. */
const LEAF = { width: 5.5 * PX, height: 8.5 * PX };
const MARGIN = 0.6 * PX;
const LEAF_MARGIN = 0.5 * PX;
const GAP = 0.4 * PX;
/** What a plate leaves of its page, above and below, so nothing of it spills. */
const PLATE_SLACK = 0.25 * PX;

type Chapter = { work: DerivativeWork; pages: WorkPage[] };

const PLATE_CHOICES: Array<[PrintPlates, string]> = [['page', 'Full page'], ['text', 'With the text'], ['column', 'In a column']];

/**
 * A chapter, or the story it is part of, set out on sheets of paper.
 *
 * The reader is for a screen: one column, its own themes, a header that
 * follows you down. Paper is a different thing, and the choices that matter
 * there -- which way up the sheet is, how many columns, where the pictures
 * go, how big the type, whether the sheets fold into a booklet -- are made
 * here, over a preview that is the sheets themselves: each the size of the
 * paper, turned the way the paper is turned, filled the way the printer
 * will fill it. Every paragraph and plate is measured at its printed width
 * and the sheets are filled from those measurements, and it is these sheets
 * that print. A picture's own place on paper can be chosen on the picture,
 * here, and is kept with it. The choices are kept for the next print and
 * are in the address, so a print set up once can be opened again the same
 * way.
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
  const booklet = options.layout === 'booklet';

  const work = useAsync((signal) => editorialApi.getWork(workId, signal), [workId]);
  // A PDF is made on the server by a browser of its own; offered only where it has one.
  const pdf = useAsync((signal) => editorialApi.pdfAvailable(signal), []);
  const tree = useAsync((signal) => editorialApi.listWorkTree(universeId, signal), [universeId]);
  const order = useMemo(
    () => (tree.data ? readingOrder(tree.data.works, workId) : null), [tree.data, workId],
  );
  // In a story whenever the story is a work other than this chapter: a story
  // of one chapter still has its cover and its title page.
  const inStory = Boolean(order && order.story.id !== workId);
  // Opened on the story itself rather than on one of its chapters: what is
  // printed is the story, its chapters in order, not the story's own record.
  const fromRoot = Boolean(order && order.at === -1 && order.pages.length > 0);
  const plated = isPlated(work.data?.type);
  const wholeStory = (options.scope === 'story' && Boolean(order) && inStory) || fromRoot;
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
  // The story's own pages hold its cover, when it has designed one. It opens
  // the whole story, and the first chapter printed on its own; a work that
  // stands alone keeps its cover among its own pages.
  const opensHere = Boolean(order && (wholeStory || (order.story.id !== workId && !order.previous) || order.story.id === workId));
  const own = useAsync(
    (signal) => (opensHere && order ? editorialApi.listWorkPages(order.story.id, signal) : Promise.resolve({ pages: [] })),
    [opensHere, order?.story.id],
  );
  const cover = (own.data?.pages ?? []).find((p) => isCover(p.design)) ?? null;
  const pictures = useAsync(
    (signal) => (plated || cover ? editorialApi.listMedia(universeId, signal) : Promise.resolve([])),
    [universeId, plated, cover?.id],
  );
  const drawnFor = (panelId: string) => (pictures.data ?? [])
    .filter((a) => a.subject?.type === 'panel' && String(a.subject.id) === panelId);
  const artOf = (page: WorkPage) => (page.panels[0] ? drawnFor(page.panels[0].id)[0] : null) ?? null;
  const book = work.data?.type === 'childrens_book';
  const ratioOf = (page: WorkPage) => pageRatio(designFor(page.design, { plated: true, book }), artOf(page));
  // A picture book prints as its pages, in the order they are read.
  const leaves = useMemo<Array<Leaf | null> | null>(() => (book && chapters.data
    ? bookLeaves(cover, chapters.data.flatMap((c) => [...c.pages].sort((a, b) => (a.afterParagraph ?? Infinity) - (b.afterParagraph ?? Infinity) || a.pageNumber - b.pageNumber)))
    : null), [book, chapters.data, cover]);

  // The tab is named for what is being printed; it is what the printer's
  // dialog and the saved PDF are called.
  useEffect(() => {
    const was = document.title;
    const name = wholeStory && order ? order.story.title : work.data?.title;
    if (name) document.title = name;
    return () => { document.title = was; };
  }, [wholeStory, order, work.data?.title]);

  // The page being filled: a sheet, or a booklet's leaf.
  const paper = booklet ? LEAF : PAPER[options.paper];
  const margin = booklet ? LEAF_MARGIN : MARGIN;
  const columns = booklet ? 1 : options.columns;
  const innerWidth = paper.width - 2 * margin;
  const innerHeight = paper.height - 2 * margin;
  const columnWidth = (innerWidth - GAP * (columns - 1)) / columns;

  const set = useMemo(() => (chapters.data ?? []).map((c) => ({
    id: c.work.id,
    title: c.work.title,
    blocks: printBlocks(toParagraphs(c.work.content ?? ''), c.pages, (page) => plateModeFor(page, ratioOf(page), options.plates)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [chapters.data, pictures.data, options.plates]);

  /**
   * Every paragraph, plate and title, set once out of sight at the width it
   * will print at, and measured. The sheets are filled from these heights.
   * Measured again whenever the type, the columns, the paper or the pictures'
   * places change, since each changes how tall something is.
   */
  const measure = useRef<HTMLDivElement>(null);
  const [heights, setHeights] = useState<{ of: Record<string, number>; for: string } | null>(null);
  const measureKey = [
    options.layout, options.paper, columns, options.size, options.plates,
    set.map((c) => `${c.id}:${c.blocks.length}:${c.blocks.map((b) => (b.kind === 'plate' ? 'P' : b.items.filter((i) => i.kind === 'plate').map((i) => (i.kind === 'plate' && i.span ? 'S' : 'c')).join(''))).join('')}`).join(','),
    chapters.data ? 'ready' : '', pictures.data ? 'drawn' : '',
  ].join('/');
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
    return paginate(set, (key) => heights.of[key] ?? 0, { columns, innerHeight, titlePage: wholeStory, cover });
  }, [chapters.data, heights, measureKey, set, columns, innerHeight, wholeStory, cover]);

  const [choosing, setChoosing] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  // A PDF takes the server a while for a book full of pictures; the button
  // says so and takes no second click until the file has arrived.
  const [makingPdf, setMakingPdf] = useState(false);
  const downloadPdf = async () => {
    if (makingPdf) return;
    setMakingPdf(true); setSaid(null);
    const url = `${API_BASE}/derivatives/surface/${encodeURIComponent(wholeStory && order ? order.story.id : workId)}/pdf?${printOptionsQuery(wholeStory ? options : { ...options, scope: 'chapter' })}`;
    try {
      const response = await fetch(url);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error((body as { error?: string }).error ?? `The server answered ${response.status}.`);
      }
      const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'story.pdf';
      const blob = await response.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
      setSaid(`The PDF could not be made: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setMakingPdf(false);
    }
  };

  // On a screen narrower than the sheet, the sheets are shown smaller, whole.
  const sheetWidth = booklet || book ? PAPER.landscape.width : paper.width;
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const fit = () => setZoom(Math.min(1, (window.innerWidth - 32) / sheetWidth));
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [sheetWidth]);

  const frame = (children: ReactNode) => (
    <Surface name="print">
      <div className="editorial-app editorial-print" style={{ ['--print-size' as string]: `${options.size}pt` }}>
        <style>{`@page { size: letter ${booklet || book ? 'landscape' : options.paper}; margin: 0; }`}</style>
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

  /** A picture's own place on paper, chosen here and kept with the plate. */
  const placePlate = async (page: WorkPage, print: PrintPlates) => {
    setChoosing(page.id);
    setSaid(null);
    try {
      await editorialApi.updateWorkPage(page.id, { design: { ...designFor(page.design, { plated: true, book }), print } });
      chapters.retry();
    } catch (e) {
      setSaid(`That picture's place was not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setChoosing(null);
    }
  };

  /**
   * A plate, sized to the room it has: a full-page plate to the sheet, less
   * the title when it shares the sheet; a spanning plate to the page's width;
   * a column plate to its column; and none taller than a sheet less room for
   * a line above and below.
   */
  const plate = (page: WorkPage, chapter: string, mode: 'page' | 'span' | 'column', withTitle = false, choice = true) => {
    const design = designFor(page.design, { plated: true, book });
    const ratio = ratioOf(page);
    const room = mode === 'page'
      ? innerHeight - (withTitle ? titleHeight(chapter) : 0) - PLATE_SLACK
      : innerHeight - 1 * PX;
    const width = Math.min(mode === 'column' ? columnWidth : innerWidth, room * ratio);
    const own = design.print ?? null;
    return (
      <figure key={`${page.id}:${mode}`} className={`editorial-print__plate editorial-print__plate--${mode}`} style={{ width }}>
        <PageCanvas page={page} design={design} pictures={drawnFor} preview />
        {choice && (
          <figcaption className="editorial-print__plate-choice" aria-label="Where this picture goes on paper">
            {PLATE_CHOICES.map(([value, name]) => (
              <button
                key={value}
                type="button"
                className="editorial-button editorial-button--toggle"
                aria-pressed={(own ?? options.plates) === value}
                disabled={choosing === page.id}
                onClick={() => void placePlate(page, value)}
              >
                {name}
              </button>
            ))}
          </figcaption>
        )}
      </figure>
    );
  };
  const item = (chapter: string, it: PrintItem, choice = true) => (it.kind === 'plate'
    ? plate(it.page, chapter, it.span ? 'span' : 'column', false, choice)
    : <p key={it.paragraph.index}><Marked text={it.paragraph.text} /></p>);
  const chapterTitle = (chapter: string) => <h2 className="editorial-print__chapter-title">{titleOf(chapter)}</h2>;
  const band = (chapter: string, b: Band, n: number) => (b.kind === 'span'
    ? <div key={n} className="editorial-print__band editorial-print__band--span">{item(chapter, b.item)}</div>
    : (
      <div key={n} className="editorial-print__band editorial-print__columns" style={{ gap: GAP }}>
        {b.columns.map((column, c) => (
          <div key={c} className="editorial-print__column" style={{ width: columnWidth }}>
            {column.map((it) => item(chapter, it))}
          </div>
        ))}
      </div>
    ));

  /** One page's content: a sheet, or a booklet's leaf. */
  const face = (s: Sheet, n: number) => {
    if (s.kind === 'cover') {
      // The cover fills the page's height, at its own upright shape.
      const design = designFor(s.page.design);
      const ratio = pageRatio(design, artOf(s.page));
      return (
        <div className="editorial-print__face editorial-print__face--plate">
          <div className="editorial-print__plate-room">
            <figure className="editorial-print__plate editorial-print__plate--page" style={{ width: Math.min(innerWidth, innerHeight * ratio) }}>
              <PageCanvas page={s.page} design={design} pictures={drawnFor} preview />
            </figure>
          </div>
        </div>
      );
    }
    if (s.kind === 'title') {
      return (
        <div className="editorial-print__face editorial-print__face--title">
          <h1 className="editorial-print__story-title">{order!.story.title}</h1>
          <ol className="editorial-print__contents">
            {set.map((c) => <li key={c.id}>{c.title}</li>)}
          </ol>
        </div>
      );
    }
    const folio = <span className="editorial-print__folio">{n}</span>;
    if (s.kind === 'plate') {
      return (
        <div className="editorial-print__face editorial-print__face--plate">
          {s.withTitle && chapterTitle(s.chapter)}
          <div className="editorial-print__plate-room">{plate(s.page, s.chapter, 'page', s.withTitle)}</div>
          {folio}
        </div>
      );
    }
    return (
      <div className="editorial-print__face">
        {s.withTitle && chapterTitle(s.chapter)}
        {s.bands.map((b, i) => band(s.chapter, b, i))}
        {folio}
      </div>
    );
  };

  const sheetStyle: CSSProperties = { width: paper.width, height: paper.height, padding: margin };
  const flat = (all: Sheet[]) => all.map((s, n) => (
    <section key={n} className={`editorial-print__sheet${n === all.length - 1 ? ' editorial-print__sheet--last' : ''}`} style={sheetStyle}>
      {face(s, n + 1)}
    </section>
  ));
  /** Two leaves a side, from the outside in, so the folded sheets read in order. */
  const folded = (all: Sheet[]) => {
    const laid = impose(all.length);
    const leaf = (k: number) => (
      <div className="editorial-print__leaf" style={{ width: LEAF.width, height: LEAF.height, padding: LEAF_MARGIN }}>
        {k ? face(all[k - 1], k) : null}
      </div>
    );
    return laid.map((side, n) => (
      <section
        key={n}
        className={`editorial-print__sheet editorial-print__sheet--booklet${n === laid.length - 1 ? ' editorial-print__sheet--last' : ''}`}
        style={{ width: PAPER.landscape.width, height: PAPER.landscape.height }}
        aria-label={`Sheet ${side.sheet}, ${side.side}`}
      >
        <span className="editorial-print__side">{`Sheet ${side.sheet} · ${side.side}`}</span>
        {leaf(side.left)}
        {leaf(side.right)}
      </section>
    ));
  };

  /**
   * A picture book's leaf: the page at the leaf's own size, one side of a
   * landscape sheet with no margin, since a picture book's pages run to
   * their edges. A spread's half is the spread at twice the leaf's width,
   * shown from its left or right edge. A page of another shape fits inside.
   */
  const leafFace = (l: Leaf | null) => {
    if (!l) return <div className="editorial-print__page-leaf editorial-print__page-leaf--blank" style={{ width: LEAF.width, height: LEAF.height }} />;
    const design = designFor(l.page.design, { plated: true, book: true });
    const canvas = <PageCanvas page={l.page} design={design} pictures={drawnFor} preview />;
    const ratio = pageRatio(design, artOf(l.page));
    return (
      <div className="editorial-print__page-leaf" style={{ width: LEAF.width, height: LEAF.height }}>
        {l.half
          ? <div className="editorial-print__page-half" style={(() => { const h = halfStyle(ratio, l.half, 100); return { width: `${parseFloat(h.width) / 100 * LEAF.width}px`, left: `${parseFloat(h.left) / 100 * LEAF.width}px`, top: `${parseFloat(h.top) / 100 * LEAF.height}px` }; })()}>{canvas}</div>
          : <div className="editorial-print__page-fit" style={{ width: Math.min(LEAF.width, LEAF.height * ratio) }}>{canvas}</div>}
      </div>
    );
  };
  const bookSheet = (key: number, left: Leaf | null, right: Leaf | null, last: boolean, label?: string) => (
    <section key={key} className={`editorial-print__sheet editorial-print__sheet--booklet${last ? ' editorial-print__sheet--last' : ''}`}
      style={{ width: PAPER.landscape.width, height: PAPER.landscape.height }} aria-label={label}>
      {label && <span className="editorial-print__side">{label}</span>}
      {leafFace(left)}
      {leafFace(right)}
    </section>
  );
  /** The book open: its pages facing each other, two to a landscape sheet. */
  const bookOpen = (all: Array<Leaf | null>) => {
    const pairs = facing(all.length);
    return pairs.map(([l, r], n) => bookSheet(n, l ? all[l - 1] : null, r ? all[r - 1] : null, n === pairs.length - 1));
  };
  /** The book folded: its leaves imposed as any booklet's are. */
  const bookFolded = (all: Array<Leaf | null>) => {
    const laid = impose(all.length);
    return laid.map((side, n) => bookSheet(n, side.left ? all[side.left - 1] : null, side.right ? all[side.right - 1] : null, n === laid.length - 1, `Sheet ${side.sheet} · ${side.side}`));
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

  const count = book ? (leaves ? (booklet ? impose(leaves.length).length / 2 : facing(leaves.length).length) : 0)
    : sheets ? (booklet ? impose(sheets.length).length / 2 : sheets.length) : 0;
  const ready = book ? Boolean(leaves) : Boolean(sheets);
  return frame(
    <>
      <ViewBar universeId={universeId} workId={workId} title={wholeStory && order ? order.story.title : work.data.title} type={work.data.type} order={order} view="print" printQuery={printOptionsQuery(options)}>
        <a
          className="editorial-button editorial-button--ghost"
          href={`${API_BASE}/derivatives/surface/${encodeURIComponent(wholeStory && order ? order.story.id : workId)}/epub`}
          download
        >
          <FontAwesomeIcon icon={faBookOpen} aria-hidden="true" />
          {' EPUB'}
        </a>
        {pdf.data?.available === false
          ? <button type="button" className="editorial-button editorial-button--ghost" disabled title="This server has no browser to render a PDF with. Use Print and save as PDF from the dialog.">
            <FontAwesomeIcon icon={faFilePdf} aria-hidden="true" />
            {' PDF'}
          </button>
          : <button
            type="button"
            className="editorial-button editorial-button--ghost"
            disabled={makingPdf || !ready}
            aria-busy={makingPdf}
            title={makingPdf ? 'The server is rendering the sheets; the file downloads when it is done.' : 'The sheets as a PDF file, made on the server.'}
            onClick={() => void downloadPdf()}
          >
            <FontAwesomeIcon icon={makingPdf ? faCircleNotch : faFilePdf} spin={makingPdf} aria-hidden="true" />
            {makingPdf ? ' Making the PDF…' : ' PDF'}
          </button>}
        <button
          type="button"
          className="editorial-button editorial-button--secondary"
          onClick={() => window.print()}
          disabled={!ready}
        >
          <FontAwesomeIcon icon={faPrint} aria-hidden="true" />
          {' Print'}
        </button>
      </ViewBar>
      <header className="editorial-print__options">
        {inStory && choice('Print', options.scope, [['chapter', 'This chapter'], ['story', 'The whole story']], (scope) => choose({ scope }))}
        {choice('Layout', options.layout, [['sheets', 'Sheets'], ['booklet', 'Folded booklet']], (layout) => choose({ layout }))}
        {!booklet && !book && choice('Paper', options.paper, [['landscape', 'Landscape'], ['portrait', 'Portrait']], (paper) => choose({ paper }))}
        {!booklet && !book && choice('Columns', options.columns, [[1, 'One'], [2, 'Two']], (columns) => choose({ columns }))}
        {plated && !book && choice('Pictures', options.plates, PLATE_CHOICES, (plates) => choose({ plates }))}
        {!book && choice('Type', options.size, PRINT_SIZES.map((s) => [s, `${s} pt`]), (size) => choose({ size }))}

        {said && <p className="editorial-print__hint editorial-print__hint--said" role="alert">{said}</p>}
        <p className="editorial-print__hint">
          {book && leaves ? (booklet
            ? `A picture book of ${leaves.length === 1 ? 'one page' : `${leaves.length} pages`} folded from ${count === 1 ? 'one letter sheet' : `${count} letter sheets`}, landscape, its pages to the edge. Print both sides, flipping on the short edge; fold the stack in half and staple along the fold. Download PDF gives the same sheets as a file.`
            : `A picture book of ${leaves.length === 1 ? 'one page' : `${leaves.length} pages`}, open: ${count === 1 ? 'one landscape letter sheet' : `${count} landscape letter sheets`}, two pages facing on each, to the edge. A spread takes a sheet of its own. Download PDF gives exactly these sheets as a file.`)
            : !sheets ? 'Letter paper. Setting the sheets…'
            : booklet
              ? `A booklet of ${sheets.length === 1 ? 'one leaf' : `${sheets.length} leaves`} on ${count === 1 ? 'one letter sheet' : `${count} letter sheets`}, landscape. Print both sides, flipping on the short edge; fold the stack in half and staple along the fold. Download PDF gives the same sheets as a file.`
              : `Letter paper, ${sheets.length === 1 ? 'one sheet' : `${sheets.length} sheets`}, as they will print. Download PDF gives exactly these sheets as a file; the print dialog's own margins can cut a sheet's foot onto a page of its own, so set them to none there. Point at a picture to choose where it goes.`}
        </p>
      </header>

      {chapters.status === 'error' ? (
        <ErrorState title="Could not gather the chapters" error={chapters.error} onRetry={chapters.retry} />
      ) : !chapters.data ? (
        <LoadingState label="Gathering the chapters…" />
      ) : (
        <>
          {/* Out of sight: everything once, at its printed width, to measure. A
              plate is measured at both widths it might be set at. */}
          <div className="editorial-print__measure editorial-print__paper" ref={measure} aria-hidden="true" lang="en">
            {set.map((c) => (
              <div key={c.id}>
                <div className="editorial-print__measured" data-measure={titleKey(c.id)} style={{ width: innerWidth }}>
                  {chapterTitle(c.id)}
                </div>
                {c.blocks.flatMap((b) => (b.kind === 'columns' ? b.items : [])).map((it) => (
                  <div
                    key={itemKey(c.id, it)}
                    className="editorial-print__measured"
                    data-measure={itemKey(c.id, it)}
                    style={{ width: it.kind === 'plate' && it.span ? innerWidth : columnWidth }}
                  >
                    {item(c.id, it, false)}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {book && leaves ? (
            <div className="editorial-print__sheets editorial-print__paper" style={{ zoom }} lang="en">
              {booklet ? bookFolded(leaves) : bookOpen(leaves)}
            </div>
          ) : sheets && (
            <div className="editorial-print__sheets editorial-print__paper" style={{ zoom }} lang="en">
              {booklet ? folded(sheets) : flat(sheets)}
            </div>
          )}
        </>
      )}
    </>,
  );
}
