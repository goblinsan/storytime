import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faArrowLeft, faBars, faChevronLeft, faChevronRight, faImage, faLink, faPenToSquare, faPrint, faTextHeight,
  faWandMagicSparkles, faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { editorialApi, type WorkPage } from '../api';
import { useAsync } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import { passageAnchor, readingMinutes, toParagraphs } from '../readerText';
import { isPlated, isReadable } from '../workFormats';
import PageCanvas from '../components/PageCanvas';
import Proposal from '../components/Proposal';
import DeleteRecord from '../components/DeleteRecord';
import { mediaUrl } from '../mediaUrl';
import { designFor, pageRatio } from '../pageDesign';
import { boardPath, printPath, readerPath, universeSectionPath } from '../paths';
import { fixAnchor, fixBrief, fixPassageOf, selectedPassage, type SelectedPassage } from '../readerFix';
import { transferredFiles, validatePanelFile } from '../panelImport';
import { readingOrder } from '../workTree';

type ReadingTheme = 'light' | 'parchment' | 'dark';
const THEMES: ReadingTheme[] = ['light', 'parchment', 'dark'];
const SIZES = [15, 16, 17, 18, 20] as const;

const store = (key: string, value: string) => {
  try { window.localStorage.setItem(key, value); } catch { /* private window */ }
};
const read = (key: string, fallback: string) => {
  try { return window.localStorage.getItem(key) ?? fallback; } catch { return fallback; }
};

export default function Reader() {
  const { id: universeId = '', workId = '' } = useParams();
  const navigate = useNavigate();

  const work = useAsync((signal) => editorialApi.getWork(workId, signal), [workId]);
  const tree = useAsync((signal) => editorialApi.listWorkTree(universeId, signal), [universeId]);
  const order = useMemo(
    () => (tree.data ? readingOrder(tree.data.works, workId) : null), [tree.data, workId],
  );

  /**
   * The reader keeps its own reading theme, because parchment is a preference
   * about reading rather than about the hour. But until somebody has expressed
   * one, the system has already said which way round the room is, and opening
   * a white page at night because nothing was stored ignores an answer they
   * gave once for everything.
   */
  const [theme, setTheme] = useState<ReadingTheme>(() => {
    const stored = read('reader.theme', '');
    if ((THEMES as string[]).includes(stored)) return stored as ReadingTheme;
    return typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  const [size, setSize] = useState(() => Number(read('reader.size', '17')) || 17);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const [copied, setCopied] = useState<number | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const proseRef = useRef<HTMLElement | null>(null);

  /**
   * A fix, asked for from the page.
   *
   * Select a word or a passage and the offer appears over it; say what is
   * wrong and the fix is filed as a revision of the chapter, quoting the
   * passage. The revision comes back as a proposal below the prose showing
   * what it changed, to put in force, send back or refuse. Nothing changes
   * by asking, and the selection is not touched: it is the agent's to fix.
   */
  const [passage, setPassage] = useState<SelectedPassage | null>(null);
  const [offerAt, setOfferAt] = useState<{ left: number; top: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const [ask, setAsk] = useState('');
  const [filing, setFiling] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const requests = useAsync((signal) => editorialApi.listWorkRequests(universeId, signal), [universeId]);
  /** The chapter's own prose requests: fixes from here, and revisions asked for anywhere. */
  const fixes = useMemo(() => (requests.data ?? []).filter((r) => (
    (r.payload as { workId?: string }).workId === workId && (r.payload?.fields ?? []).includes('content')
  )), [requests.data, workId]);
  const writing = fixes.filter((r) => !r.payload?.proposed);
  const ready = fixes.filter((r) => r.payload?.proposed);

  // While a fix is being written, look again until it arrives.
  const { retry: lookAgain, data: seen } = requests;
  useEffect(() => {
    if (!writing.length) return undefined;
    const timer = window.setTimeout(lookAgain, 5000);
    return () => window.clearTimeout(timer);
  }, [writing.length, seen, lookAgain]);

  useEffect(() => {
    if (!said) return undefined;
    const timer = window.setTimeout(() => setSaid(null), 5000);
    return () => window.clearTimeout(timer);
  }, [said]);

  const offerFix = useCallback(() => {
    if (asking) return;
    const selection = window.getSelection();
    const found = selectedPassage(selection, proseRef.current);
    if (!found || !selection || !viewportRef.current) { setPassage(null); setOfferAt(null); return; }
    const rect = selection.getRangeAt(0).getBoundingClientRect();
    const frame = viewportRef.current.getBoundingClientRect();
    setPassage(found);
    setOfferAt({ left: rect.left + rect.width / 2 - frame.left, top: rect.top - frame.top });
  }, [asking]);

  useEffect(() => {
    document.addEventListener('selectionchange', offerFix);
    return () => document.removeEventListener('selectionchange', offerFix);
  }, [offerFix]);

  /**
   * An edit made by hand, a paragraph at a time: a word that is wrong, a
   * sentence to tighten. The paragraph opens as a box where it stands, and
   * saving writes only that paragraph back into the chapter; the version
   * before is kept with the chapter's drafts, as every save is.
   */
  const [editing, setEditing] = useState<{ index: number; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const paragraphs = useMemo(
    () => toParagraphs(work.data?.content ?? ''), [work.data],
  );
  const startEdit = (index: number) => {
    const p = paragraphs.find((x) => x.index === index);
    if (!p) return;
    setAsking(false);
    setPassage(null);
    setOfferAt(null);
    window.getSelection()?.removeAllRanges();
    setEditing({ index, text: p.text });
  };
  const saveEdit = async () => {
    if (!editing || saving || !work.data) return;
    const p = paragraphs.find((x) => x.index === editing.index);
    if (!p) return;
    const text = editing.text.trim();
    if (text === p.text) { setEditing(null); return; }
    setSaving(true);
    try {
      const was = work.data.content ?? '';
      const content = was.slice(0, p.startOffset) + text + was.slice(p.endOffset);
      await editorialApi.updateWorkRecord(workId, { content, draftReason: 'Before an edit made in the reader' });
      setEditing(null);
      setSaid('Saved.');
      work.retry();
    } catch (e) {
      setSaid(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setSaving(false);
    }
  };

  const fileFix = async () => {
    if (!passage || filing) return;
    setFiling(true);
    try {
      await editorialApi.askForWorkCanon(universeId, workId, ['content'], fixBrief(passage, ask), { revise: true, passage });
      setSaid('Asked. The fix arrives below the chapter as a proposal, showing what it changed.');
      setAsking(false);
      setAsk('');
      setPassage(null);
      setOfferAt(null);
      window.getSelection()?.removeAllRanges();
      requests.retry();
    } catch (e) {
      setSaid(`Not asked: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setFiling(false);
    }
  };

  // A new chapter opens at its first line, not wherever the last one was left.
  useEffect(() => { window.scrollTo(0, 0); }, [workId]);

  useEffect(() => { store('reader.theme', theme); }, [theme]);
  useEffect(() => { store('reader.size', String(size)); }, [size]);

  useEffect(() => {
    const onScroll = () => {
      const doc = document.documentElement;
      const scrollable = doc.scrollHeight - doc.clientHeight;
      setProgress(scrollable <= 0 ? 0 : Math.min(1, doc.scrollTop / scrollable));
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [workId]);

  const copyPassageLink = useCallback(async (index: number) => {
    const url = `${window.location.origin}${window.location.pathname}#${passageAnchor(index)}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Clipboard can be blocked; the anchor still works as a link.
    }
    setCopied(index);
    window.setTimeout(() => setCopied(null), 1600);
  }, []);

  /**
   * An illustrated work stops for its plates.
   *
   * The prose is one column and the plates are pages inside it, each placed
   * after a passage by number -- so the reader counts paragraphs the same way
   * the studio does, and a plate falls exactly where it was put. Nothing is
   * fetched for a work that has no plates to fetch.
   */
  const plated = isPlated(work.data?.type);
  const book = work.data?.type === 'childrens_book';
  const plates = useAsync(
    (signal) => (plated ? editorialApi.listWorkPages(workId, signal) : Promise.resolve({ pages: [] })),
    [workId, plated],
  );
  const pictures = useAsync(
    (signal) => (plated ? editorialApi.listMedia(universeId, signal) : Promise.resolve([])),
    [universeId, plated],
  );
  const drawnFor = useCallback(
    (panelId: string) => (pictures.data ?? []).filter((a) => a.subject?.type === 'panel' && String(a.subject.id) === panelId),
    [pictures.data],
  );
  const plate = (page: WorkPage) => {
    const design = designFor(page.design, { plated, book });
    const art = page.panels[0] ? drawnFor(page.panels[0].id)[0] : null;
    const ratio = pageRatio(design, art);
    return (
    // Sized by height, whatever its shape: a wide plate spans the prose and a
    // tall one stops short of filling the window.
    <figure className="editorial-reader__plate" key={page.id} style={{ ['--plate-ratio' as string]: ratio }}>
      <PageCanvas page={page} design={design} pictures={drawnFor} preview />
      {page.note && <figcaption className="editorial-reader__plate-note">{page.note}</figcaption>}
      {/* What can be done with it from here: opened in the studio, saved as a
          file, or taken out of the chapter. Faint until the plate is pointed at. */}
      <div className="editorial-reader__plate-tools">
        <Link className="editorial-link" to={`${boardPath(universeId, workId)}?plate=${encodeURIComponent(page.id)}`}>
          Edit in the studio
        </Link>
        {art && (
          <a className="editorial-link" href={mediaUrl(art.url)} download={`${(work.data?.title ?? 'picture').replace(/[^\w-]+/g, '-')}-plate-${page.pageNumber}${art.url.match(/\.[a-z0-9]+$/i)?.[0] ?? '.png'}`}>
            Download
          </a>
        )}
        <DeleteRecord
          what="plate"
          name={art ? 'this plate; its picture stays in the media library' : 'this plate'}
          muted
          onDelete={() => editorialApi.deleteWorkPage(page.id)}
          onDeleted={() => { plates.retry(); setSaid('The plate is gone from the chapter. Its picture is still in the media library.'); }}
          onSaid={setSaid}
        />
      </div>
    </figure>
    );
  };
  /** The plates read after a given count of passages; 0 is before the first. */
  const platesAfter = (count: number) => (plates.data?.pages ?? [])
    .filter((p) => p.afterParagraph === count).map(plate);
  /**
   * A new picture, placed here, without leaving the page.
   *
   * The picture icon opens a slot where the plate will fall. A picture
   * dropped, pasted or chosen there becomes the plate: made with its one
   * frame, placed after this passage, the picture kept in the frame, and the
   * page shows it where it is. "Draw it" makes the same plate and opens the
   * studio on it, for a picture that is still to be drawn. Adding one used to
   * mean finding the studio, adding a plate, adding a frame and then placing
   * it by passage number.
   */
  const [slot, setSlot] = useState<number | null>(null);
  const [placing, setPlacing] = useState(false);
  const [over, setOver] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const makePlate = async (after: number) => {
    const added = await editorialApi.addWorkPage(workId, '', after);
    const frame = await editorialApi.addWorkPanel(added.id);
    return { plate: added.id, frame: frame.id };
  };
  const placePicture = async (after: number, files: File[]) => {
    if (placing) return;
    if (files.length !== 1) { setSaid('One picture at a time.'); return; }
    setPlacing(true);
    try {
      await validatePanelFile(files[0]);
      const made = await makePlate(after);
      await editorialApi.uploadPicture(universeId, files[0], { type: 'panel', id: made.frame }, 'panel');
      setSlot(null);
      setSaid('Placed. Open the studio from the works page to move it or change how it sits.');
      plates.retry();
      pictures.retry();
    } catch (e) {
      setSaid(`Not placed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setPlacing(false);
    }
  };
  const drawPicture = async (after: number) => {
    if (placing) return;
    setPlacing(true);
    try {
      const made = await makePlate(after);
      navigate(`${boardPath(universeId, workId)}?plate=${encodeURIComponent(made.plate)}`);
    } catch (e) {
      setSaid(`No plate made: ${e instanceof Error ? e.message : String(e)}`);
      setPlacing(false);
    }
  };
  // A picture pasted while the slot is open goes into it.
  useEffect(() => {
    if (slot === null) return undefined;
    const onPaste = (e: ClipboardEvent) => {
      const files = e.clipboardData ? transferredFiles(e.clipboardData) : [];
      if (files.length) { e.preventDefault(); void placePicture(slot, files); }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  });
  /** The slot, open where the plate will fall. */
  const pictureSlot = (after: number) => (slot === after ? (
    <div
      className={`editorial-reader__slot${over ? ' editorial-reader__slot--over' : ''}`}
      role="group"
      aria-label={after === 0 ? 'A picture to open the chapter' : `A picture after paragraph ${after}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); void placePicture(after, transferredFiles(e.dataTransfer)); }}
    >
      <p className="editorial-reader__slot-text">
        {placing ? 'Placing…' : 'Drop a picture here, paste one, or choose a file. It will sit exactly here.'}
      </p>
      <div className="editorial-reader__slot-actions">
        <button type="button" className="editorial-button editorial-button--secondary" disabled={placing} onClick={() => chooser.current?.click()}>
          Choose a picture
        </button>
        <button type="button" className="editorial-link" disabled={placing} onClick={() => void drawPicture(after)}>
          Draw it in the studio
        </button>
        <button type="button" className="editorial-link" disabled={placing} onClick={() => setSlot(null)}>Cancel</button>
      </div>
      <input
        ref={chooser}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void placePicture(after, files); }}
      />
    </div>
  ) : null);

  // Every branch renders inside the token root: tokens.css declares the
  // --editorial-* tokens on .editorial-app, and the reader sits outside the
  // shell, so a loading or error state without it falls back to raw UA styling.
  const frame = (children: React.ReactNode) => (
    <Surface name="reader">
      <div className={`editorial-app editorial-reader editorial-reader--theme-${theme}`}>
        {children}
      </div>
    </Surface>
  );

  if (work.status === 'loading') return frame(<LoadingState label="Opening…" />);
  if (work.status === 'error') {
    return frame(
      <ErrorState title="Could not open this work" error={work.error} onRetry={work.retry} />,
    );
  }

  // Opened on a work that is made of parts -- a story rather than a chapter --
  // read it from its first written part rather than show its empty page.
  if (order && order.at === -1 && order.pages.length) {
    const first = order.pages.find((p) => p.words > 0);
    if (first) return <Navigate to={readerPath(universeId, first.id)} replace />;
  }

  const inStory = Boolean(order && order.pages.length > 1);
  // The drawer is this story's contents. A work that stands alone has no
  // contents, so it lists the other works that can be read instead.
  const contents = inStory
    ? order!.pages
    : (tree.data?.works ?? []).filter((w) => !w.parentId && w.words > 0 && isReadable(w.type));
  const minutes = readingMinutes(work.data.content ?? '');

  return frame(
    <>
        <header className="editorial-reader-header">
          <button
            type="button"
            className="editorial-button editorial-button--icon editorial-reader-header__back-btn"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open chapter list"
            aria-expanded={drawerOpen}
          >
            <FontAwesomeIcon icon={faBars} aria-hidden="true" />
          </button>

          {/* Where the arrow goes is said, because an arrow alone was taken
              for "the previous chapter" and led out of the story instead. */}
          <Link
            className="editorial-button editorial-button--icon editorial-reader-header__back-btn"
            to={`${universeSectionPath(universeId, 'works')}?open=${encodeURIComponent(inStory ? order!.story.id : workId)}`}
            aria-label="Back to the works, on this story"
          >
            <FontAwesomeIcon icon={faArrowLeft} aria-hidden="true" />
            <span className="editorial-reader-header__back-word">Works</span>
          </Link>

          <div className="editorial-reader-header__title">{work.data.title}</div>

          <div className="editorial-reader-header__meta">{minutes} min</div>

          {/* The chapter before and after, from the top of the page as well
              as the foot of it. */}
          {inStory && (
            <nav className="editorial-reader-header__turn" aria-label="Chapters">
              {order!.previous ? (
                <Link
                  className="editorial-button editorial-button--icon editorial-reader-header__back-btn"
                  to={readerPath(universeId, order!.previous.id)}
                  aria-label={`Previous: ${order!.previous.title}`}
                  title={order!.previous.title}
                >
                  <FontAwesomeIcon icon={faChevronLeft} aria-hidden="true" />
                  <span className="editorial-reader-header__turn-word">Previous</span>
                </Link>
              ) : (
                <span className="editorial-button editorial-button--icon editorial-reader-header__back-btn editorial-reader-header__turn-none" aria-hidden="true">
                  <FontAwesomeIcon icon={faChevronLeft} />
                  <span className="editorial-reader-header__turn-word">Previous</span>
                </span>
              )}
              {order!.next ? (
                <Link
                  className="editorial-button editorial-button--icon editorial-reader-header__back-btn"
                  to={readerPath(universeId, order!.next.id)}
                  aria-label={`Next: ${order!.next.title}`}
                  title={order!.next.title}
                >
                  <span className="editorial-reader-header__turn-word">Next</span>
                  <FontAwesomeIcon icon={faChevronRight} aria-hidden="true" />
                </Link>
              ) : (
                <span className="editorial-button editorial-button--icon editorial-reader-header__back-btn editorial-reader-header__turn-none" aria-hidden="true">
                  <span className="editorial-reader-header__turn-word">Next</span>
                  <FontAwesomeIcon icon={faChevronRight} />
                </span>
              )}
            </nav>
          )}

          <div className="editorial-reader-header__actions">
            {fixes.length > 0 && (
              <a className="editorial-link editorial-reader-header__fixes" href="#fixes">
                {ready.length
                  ? `${ready.length} to review`
                  : `${writing.length} being written`}
              </a>
            )}
            <Link
              className="editorial-button editorial-button--icon editorial-reader-header__back-btn"
              to={printPath(universeId, workId)}
              aria-label="Set out for printing"
              title="Print"
            >
              <FontAwesomeIcon icon={faPrint} aria-hidden="true" />
            </Link>
            <button
              type="button"
              className="editorial-button editorial-button--icon editorial-reader-header__back-btn"
              onClick={() => setPanelOpen((v) => !v)}
              aria-label="Typography settings"
              aria-expanded={panelOpen}
            >
              <FontAwesomeIcon icon={faTextHeight} aria-hidden="true" />
            </button>
          </div>

          <div className="editorial-reader-progress">
            <div
              className="editorial-reader-progress__bar"
              style={{ transform: `scaleX(${progress})` }}
              role="progressbar"
              aria-label="Reading progress"
              aria-valuenow={Math.round(progress * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
            />
          </div>
        </header>

        {panelOpen && (
          <div className="editorial-reader-typography-panel">
            <div className="editorial-reader-typography-panel__row">
              <span className="editorial-reader-typography-panel__label">Size</span>
              <div className="editorial-reader-typography-panel__btn-group">
                {SIZES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="editorial-button editorial-button--toggle"
                    onClick={() => setSize(s)}
                    aria-pressed={size === s}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <div className="editorial-reader-typography-panel__row">
              <span className="editorial-reader-typography-panel__label">Page</span>
              <div className="editorial-reader-typography-panel__btn-group">
                {THEMES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className="editorial-button editorial-button--toggle"
                    onClick={() => setTheme(t)}
                    aria-pressed={theme === t}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        <div className="editorial-reader__viewport" ref={viewportRef}>
          <article
            className="editorial-reader__prose"
            style={{ ['--reader-font-size' as string]: `${size}px` }}
            ref={proseRef}
          >
            {/* The title, then the prose. In brief is the author's plan for the
                chapter -- what happens in it -- and printed above the first
                line it gave the chapter away before it was read. */}
            <h1 className="editorial-reader__chapter-title">
              {work.data.title}
              {plated && (
                <>
                  {' '}
                  <button
                    type="button"
                    className="editorial-link editorial-passage-link"
                    disabled={placing}
                    onClick={() => setSlot(slot === 0 ? null : 0)}
                    aria-label="Add a picture that opens the chapter"
                    title="Add a picture that opens the chapter"
                  >
                    <FontAwesomeIcon icon={faImage} aria-hidden="true" />
                  </button>
                </>
              )}
            </h1>

            {pictureSlot(0)}
            {platesAfter(0)}

            {paragraphs.length === 0 ? (
              <p>This work has no prose yet.</p>
            ) : (
              paragraphs.map((p) => (
                <Fragment key={p.index}>
                {editing?.index === p.index ? (
                  <div className="editorial-reader__edit" id={passageAnchor(p.index)}>
                    <textarea
                      className="editorial-field__input editorial-reader__edit-box"
                      aria-label={`Paragraph ${p.index + 1}`}
                      value={editing.text}
                      autoFocus
                      onChange={(e) => setEditing({ index: p.index, text: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setEditing(null);
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void saveEdit(); }
                      }}
                    />
                    <div className="editorial-reader__edit-actions">
                      <button
                        type="button"
                        className="editorial-button editorial-button--secondary"
                        disabled={saving}
                        onClick={() => void saveEdit()}
                      >
                        {saving ? 'Saving…' : 'Save'}
                      </button>
                      <button type="button" className="editorial-link" onClick={() => setEditing(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                <p id={passageAnchor(p.index)}>
                  {p.text}
                  {' '}
                  <button
                    type="button"
                    className="editorial-link editorial-passage-link"
                    onClick={() => copyPassageLink(p.index)}
                    aria-label={`Copy a link to paragraph ${p.index + 1}`}
                    title="Copy link to this passage"
                  >
                    <FontAwesomeIcon icon={faLink} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="editorial-link editorial-passage-link"
                    onClick={() => startEdit(p.index)}
                    aria-label={`Edit paragraph ${p.index + 1}`}
                    title="Edit this paragraph"
                  >
                    <FontAwesomeIcon icon={faPenToSquare} aria-hidden="true" />
                  </button>
                  {plated && (
                    <button
                      type="button"
                      className="editorial-link editorial-passage-link"
                      disabled={placing}
                      onClick={() => setSlot(slot === p.index + 1 ? null : p.index + 1)}
                      aria-label={`Add a picture after paragraph ${p.index + 1}`}
                      title="Add a picture after this paragraph"
                    >
                      <FontAwesomeIcon icon={faImage} aria-hidden="true" />
                    </button>
                  )}
                  {copied === p.index && (
                    <span className="editorial-copied-feedback" role="status">Link copied</span>
                  )}
                </p>
                )}
                {pictureSlot(p.index + 1)}
                {platesAfter(p.index + 1)}
                </Fragment>
              ))
            )}

            {/* Placed past the end of the prose, or not placed at all: still
                read, at the end, rather than silently left out. */}
            {(plates.data?.pages ?? [])
              .filter((p) => p.afterParagraph == null || p.afterParagraph > paragraphs.length)
              .map(plate)}

            {fixes.length > 0 && (
              <section className="editorial-reader__fixes" id="fixes" aria-label="Proposed fixes">
                <h2 className="editorial-reader__fixes-title">Proposed fixes</h2>
                {writing.length > 0 && (
                  <p className="editorial-reader__fixes-note" role="status">
                    {`Being written: ${writing.length === 1 ? 'one fix' : `${writing.length} fixes`}. `}
                    Each arrives here as a proposal showing what it changed.
                  </p>
                )}
                {ready.map((row) => {
                  const about = fixPassageOf(row.payload);
                  const anchor = about && fixAnchor(about, paragraphs);
                  return (
                    <div key={row.id} className="editorial-reader__fix">
                      {about && (
                        <p className="editorial-reader__fix-about">
                          {`For paragraph ${about.paragraph + 1}, «${about.excerpt}». `}
                          {anchor && <a className="editorial-link" href={anchor}>Go to it</a>}
                        </p>
                      )}
                      <Proposal
                        request={row}
                        labelFor={(key) => (key === 'content' ? 'The prose' : key)}
                        readCurrent={async () => {
                          const w = await editorialApi.getWork(workId);
                          return { content: w.content ?? '' };
                        }}
                        onAccept={async (proposed) => {
                          await editorialApi.updateWorkRecord(workId, {
                            ...proposed, draftReason: 'Before a fix asked for in the reader was put in force',
                          });
                        }}
                        onChanged={() => { requests.retry(); work.retry(); }}
                        onSaid={setSaid}
                      />
                    </div>
                  );
                })}
              </section>
            )}

            {/* The way on from the last line. Without it, the end of Chapter 1
                was the end of the story as far as the page could tell. */}
            {order && paragraphs.length > 0 && (
              <nav className="editorial-reader__turn" aria-label="Turn the page">
                {order.previous && (
                  <Link className="editorial-reader__turn-link" to={readerPath(universeId, order.previous.id)}>
                    <span className="editorial-reader__turn-label">Previous</span>
                    <span className="editorial-reader__turn-title">{`← ${order.previous.title}`}</span>
                  </Link>
                )}
                {order.next ? (
                  <Link
                    className="editorial-reader__turn-link editorial-reader__turn-link--next"
                    to={readerPath(universeId, order.next.id)}
                  >
                    <span className="editorial-reader__turn-label">Next</span>
                    <span className="editorial-reader__turn-title">{`${order.next.title} →`}</span>
                  </Link>
                ) : inStory ? (
                  <p className="editorial-reader__turn-end">
                    {`The end of ${order.story.title}, as far as it is written. `}
                    <Link to={`${universeSectionPath(universeId, 'works')}?open=${encodeURIComponent(order.story.id)}`}>
                      Back to the work
                    </Link>
                  </p>
                ) : null}
              </nav>
            )}
          </article>

          {passage && offerAt && !asking && (
            <div
              className="editorial-selection-toolbar"
              style={{ left: offerAt.left, top: offerAt.top }}
              // Pressing the offer must not let go of the selection it is about.
              onPointerDown={(e) => e.preventDefault()}
            >
              <button type="button" className="editorial-button editorial-button--ghost" onClick={() => setAsking(true)}>
                <FontAwesomeIcon icon={faWandMagicSparkles} aria-hidden="true" />
                {' Ask for a fix'}
              </button>
              <button type="button" className="editorial-button editorial-button--ghost" onClick={() => startEdit(passage.paragraph)}>
                <FontAwesomeIcon icon={faPenToSquare} aria-hidden="true" />
                {' Edit'}
              </button>
            </div>
          )}

          {passage && asking && (
            <div className="editorial-reader-fix" role="dialog" aria-label="Ask for a fix">
              <p className="editorial-reader-fix__quote">
                {`Paragraph ${passage.paragraph + 1}: «${passage.excerpt}»`}
              </p>
              <label className="editorial-reader-fix__label" htmlFor="reader-fix-ask">
                What should change? The agent revises this passage and leaves the rest as it is.
              </label>
              <textarea
                id="reader-fix-ask"
                className="editorial-field__input"
                rows={2}
                value={ask}
                autoFocus
                placeholder="Simpler words, or a shorter sentence, or say what is wrong."
                onChange={(e) => setAsk(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setAsking(false);
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void fileFix(); }
                }}
              />
              <div className="editorial-reader-fix__actions">
                <button
                  type="button"
                  className="editorial-button editorial-button--secondary"
                  disabled={filing}
                  onClick={() => void fileFix()}
                >
                  {filing ? 'Asking…' : 'Ask for the fix'}
                </button>
                <button type="button" className="editorial-link" onClick={() => setAsking(false)}>Cancel</button>
              </div>
            </div>
          )}

          {said && <span className="editorial-copied-feedback" role="status">{said}</span>}
        </div>

        {drawerOpen && (
          <div
            className="editorial-sidebar-backdrop editorial-sidebar-backdrop--visible"
            role="presentation"
            aria-hidden="true"
            onClick={() => setDrawerOpen(false)}
          />
        )}

        <nav
          className={`editorial-chapter-drawer ${drawerOpen ? 'editorial-chapter-drawer--open' : ''}`}
          aria-label="Chapters"
        >
          <div className="editorial-reader-header">
            <div className="editorial-reader-header__title">
              {inStory ? order!.story.title : 'In this universe'}
            </div>
            <button
              type="button"
              className="editorial-button editorial-button--icon editorial-reader-header__back-btn"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close chapter list"
            >
              <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
            </button>
          </div>
          {contents.map((w) => (w.words > 0 ? (
            <Link
              key={w.id}
              className={`editorial-chapter-drawer__item${w.id === workId ? ' editorial-chapter-drawer__item--active' : ''}`}
              to={readerPath(universeId, w.id)}
              onClick={() => setDrawerOpen(false)}
              aria-current={w.id === workId ? 'page' : undefined}
            >
              {inStory && w.partNumber != null && (
                <span className="editorial-chapter-drawer__item-num">{`Part ${w.partNumber}`}</span>
              )}
              {w.title}
            </Link>
          ) : (
            // In the contents, because it is part of the story; not a link,
            // because there is nothing on the other side of it yet.
            <span key={w.id} className="editorial-chapter-drawer__item editorial-chapter-drawer__item--unwritten">
              {w.partNumber != null && <span className="editorial-chapter-drawer__item-num">{`Part ${w.partNumber} · not written yet`}</span>}
              {w.title}
            </span>
          )))}
        </nav>
    </>,
  );
}
