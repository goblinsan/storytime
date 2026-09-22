import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faChevronUp, faPlus } from '@fortawesome/free-solid-svg-icons';
import { editorialApi, WORK_PLATES_REQUEST, type CanonRequest, type MediaAsset, type WorkPage, type WorkPanel } from '../api';
import Collaborate from '../components/Collaborate';
import PageDesigner from '../components/PageDesigner';
import PageCanvas from '../components/PageCanvas';
import PanelArtwork from '../components/PanelArtwork';
import DeleteRecord from '../components/DeleteRecord';
import ViewBar from '../components/ViewBar';
import { readingOrder } from '../workTree';
import { validatePanelFile } from '../panelImport';
import { BOOK_DESIGN, COVER_DESIGN, coverTexts, designFor, isCover, wordsLayout } from '../pageDesign';
import Proposal from '../components/Proposal';
import { useAsync, useRefreshOnFiled, useRefreshWhile } from '../useAsync';
import { toParagraphs } from '../readerText';
import { ErrorState, LoadingState } from '../components/StateViews';
import { formName, isPlated } from '../workFormats';
import { themeStyle } from '../themes';


/**
 * The board sits outside the shell, so nothing above it has painted the
 * universe's theme or answered light or dark. It reads the same key the shell
 * writes and the same theme the universe is set to, or it opens as a white
 * page in a dark room.
 */
const appearanceNow = (): 'light' | 'dark' => {
  try {
    const stored = window.localStorage.getItem('editorial.appearance');
    if (stored === 'dark' || stored === 'light') return stored;
  } catch { /* private window: fall through to what the system says */ }
  return typeof window !== 'undefined'
    && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
};

/**
 * A chapter as it is drawn: pages, and the panels on them.
 *
 * Prose is read in a line and the reader gives it one column. A graphic novel
 * is not read that way -- a page is a unit the eye takes whole, and a panel is
 * a thing an artist is handed -- so this shows a page as a page: its panels
 * side by side, in order, each carrying the four things a panel is made of
 * (what is drawn, the framing, the narration over it, and who speaks).
 *
 * The same board reads a storyboard, where a page is a scene and a panel is a
 * shot: the framing column that reads as an afterthought in a comic is the
 * column a shot list is read down, so it leads the card.
 */
export default function Board() {
  const { id: universeId = '', workId = '' } = useParams();
  const work = useAsync((signal) => editorialApi.getWork(workId, signal), [workId]);
  const universe = useAsync((signal) => editorialApi.getUniverse(universeId, signal), [universeId]);
  const asked = useAsync((signal) => editorialApi.listPanelRequests(universeId, signal), [universeId]);
  const media = useAsync((signal) => editorialApi.listMedia(universeId, signal), [universeId]);
  const appearance = appearanceNow();
  // While a page is being broken into panels, keep looking: the answer is
  // written by something else and the board has no other way to know.
  useRefreshWhile((asked.data ?? []).some((r) => r.status === 'generated' && !r.payload?.proposed), asked.retry);
  // Polling only looks again while something already fetched is unanswered,
  // so anything a thread files after that fetch is in neither. The thread
  // says when it files; this is the page hearing it.
  useRefreshOnFiled(asked.retry);
  const board = useAsync((signal) => editorialApi.listWorkPages(workId, signal), [workId]);
  // The chapters on either side, and all of them: the studio is entered for
  // one chapter, and the next one used to mean leaving and coming back.
  const tree = useAsync((signal) => editorialApi.listWorkTree(universeId, signal), [universeId]);
  const order = tree.data ? readingOrder(tree.data.works, workId) : null;
  const [busy, setBusy] = useState(false);
  const importing = useRef(false);
  const [said, setSaid] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // Opened on one plate, from the reader's "add a picture here": that plate,
  // with its frame's editor open, so the image can be dropped in at once.
  const [params] = useSearchParams();
  const wanted = params.get('plate');
  const [activeId, setActiveId] = useState<string | null>(wanted);
  const [greeted, setGreeted] = useState(false);
  const [view, setView] = useState<'design' | 'script'>('design');
  const [layoutDirty, setLayoutDirty] = useState(false);
  const leaveDesign = () => !layoutDirty || window.confirm('Discard unsaved layout changes? Save the layout first to keep them.');

  // Plates on the rail in the order they are read: where each falls in the
  // prose, the unplaced last. A graphic novel's pages are read by number.
  const plated = isPlated(work.data?.type);
  // A storybook: its plates are spreads, with words set on them.
  const book = work.data?.type === 'childrens_book';
  const pages = [...(board.data?.pages ?? [])].sort((a, b) => (plated
    ? (a.afterParagraph ?? Infinity) - (b.afterParagraph ?? Infinity) || a.pageNumber - b.pageNumber
    : a.pageNumber - b.pageNumber));
  const activePage = pages.find((p) => p.id === activeId) ?? pages[0];
  useEffect(() => {
    if (greeted || !wanted || !board.data) return;
    const page = board.data.pages.find((p) => p.id === wanted);
    if (page?.panels[0]) setEditing(page.panels[0].id);
    setGreeted(true);
  }, [greeted, wanted, board.data]);
  const panels = pages.reduce((n, p) => n + p.panels.length, 0);
  /**
   * An illustrated form is prose that stops for a plate, so the studio speaks
   * of plates and illustrations rather than pages and panels, and every plate
   * is placed into the passage count of the prose beside it.
   */
  const paragraphs = plated ? toParagraphs(work.data?.content ?? '').length : 0;
  // A storybook's words, for its spreads to carry.
  const prose = book ? toParagraphs(work.data?.content ?? '').map((p) => p.text) : [];
  // Opened on a work that has parts (a story, a novel, a book) rather than
  // on one of them: its own pages are its cover.
  const root = Boolean(order && order.at === -1 && order.pages.length > 0);
  const leaf = root ? 'cover' : plated && !book ? 'plate' : 'page';
  const mark = plated ? 'illustration' : 'panel';
  // What has been asked of the part as a whole: where its plates fall.
  const forWork = (asked.data ?? [])
    .filter((r) => r.artifactType === WORK_PLATES_REQUEST
      && (r.payload as { workId?: string }).workId === workId);
  // A page's own asks; a panel's are read off the same list by its id.
  const forPage = (pageId: string) => (asked.data ?? [])
    .filter((r) => (r.payload as { pageId?: string; panelId?: string }).pageId === pageId
      && !(r.payload as { panelId?: string }).panelId);
  const forPanel = (panelId: string) => (asked.data ?? [])
    .filter((r) => (r.payload as { panelId?: string }).panelId === panelId);
  const drawnFor = (panelId: string) => (media.data ?? [])
    .filter((a) => a.subject?.type === 'panel' && String(a.subject.id) === panelId);

  /** A page or spread on a part, with a frame for the picture and these words in a box. */
  const pageOfWords = async (onWork: string, text: string, as: 'page' | 'spread') => {
    const added = await editorialApi.addWorkPage(onWork, '');
    await editorialApi.addWorkPanel(added.id);
    await editorialApi.updateWorkPage(added.id, { design: wordsLayout(text, as) });
    return added;
  };
  // The parts of a storybook opened on the story itself, which its pages are
  // made on: one page for each part that has words and no page yet.
  const partsWithoutSpreads = async () => {
    const parts: { id: string; title: string; text: string }[] = [];
    for (const part of order?.pages ?? []) {
      if (!part.words) continue;
      const had = await editorialApi.listWorkPages(part.id);
      if (had.pages.length) continue;
      const full = await editorialApi.getWork(part.id);
      parts.push({ id: part.id, title: part.title, text: toParagraphs(full.content ?? '').map((p) => p.text).join('\n\n') });
    }
    return parts;
  };
  const run = async <T,>(what: () => Promise<T>, done: string | ((result: T) => string)) => {
    setBusy(true);
    setSaid(null);
    try {
      const result = await what();
      setSaid(typeof done === 'function' ? done(result) : done);
      board.retry();
    } catch (e) {
      setSaid(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  /**
   * One page moved up or down the rail; the rest keep their order. For a
   * plate, up and down are about where it is read: two neighbouring plates
   * exchange the passages they fall after, and the numbers follow. A plate
   * that is not placed has no place to exchange, so it only changes number.
   */
  const reorderPages = async (from: number, to: number) => {
    if (to < 0 || to >= pages.length || !leaveDesign()) return;
    const ids = pages.map((p) => p.id);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    const a = pages[from];
    const b = pages[to];
    const swap = plated && a.afterParagraph != null && b.afterParagraph != null && a.afterParagraph !== b.afterParagraph;
    await run(async () => {
      if (swap) {
        await editorialApi.updateWorkPage(a.id, { afterParagraph: b.afterParagraph });
        await editorialApi.updateWorkPage(b.id, { afterParagraph: a.afterParagraph });
      }
      await editorialApi.reorderWorkPages(workId, ids);
    }, swap
      ? `The plate now falls ${b.afterParagraph === 0 ? 'before the first passage' : `after passage ${b.afterParagraph}`}.`
      : `${leaf[0].toUpperCase()}${leaf.slice(1)} ${from + 1} is now ${leaf} ${to + 1}.`);
  };

  const importImage = async (panelId: string, files: File[]) => {
    if (importing.current || busy) return;
    if (files.length !== 1) { setSaid('Drop or paste one image at a time into a panel.'); return; }
    importing.current = true;
    try {
      await run(async () => {
        await validatePanelFile(files[0]);
        await editorialApi.uploadPicture(universeId, files[0], { type: 'panel', id: panelId }, 'panel');
        media.retry();
      }, 'Image added to the panel. Previous artwork remains in the media library.');
    } finally { importing.current = false; }
  };

  if (work.status === 'loading' || board.status === 'loading') {
    return <LoadingState label="Reading the pages…" />;
  }
  if (work.status === 'error') {
    return <ErrorState title="Could not read this part" error={work.error} onRetry={work.retry} />;
  }
  if (board.status === 'error') {
    return <ErrorState title="Could not read its pages" error={board.error} onRetry={board.retry} />;
  }

  return (
    <div
      className="editorial-app editorial-board"
      style={themeStyle(universe.data?.themeId ?? 'neutral-codex', null, appearance)}
      data-appearance={appearance}
    >
      <ViewBar universeId={universeId} workId={workId} title={work.data?.title ?? 'Pages'} type={work.data?.type} order={order} view="studio" before={leaveDesign}
        meta={[formName(work.data?.type), `${pages.length} ${pages.length === 1 ? leaf : `${leaf}s`}`,
          `${panels} ${panels === 1 ? mark : `${mark}s`}`,
          plated ? `${paragraphs} ${paragraphs === 1 ? 'passage' : 'passages'} of prose` : null,
        ].filter(Boolean).join(' · ')}>
        <button
          type="button"
          className="editorial-button editorial-button--secondary"
          disabled={busy}
          onClick={() => { if (leaveDesign()) void run(async () => {
            if (root) {
              // A cover: one upright page with a frame for its picture and the
              // title set across the top, to dress as the work wants.
              const added = await editorialApi.addWorkPage(workId, '');
              const frame = await editorialApi.addWorkPanel(added.id);
              await editorialApi.updateWorkPage(added.id, { design: { ...COVER_DESIGN, frames: { [frame.id]: { x: 0, y: 0, width: 100, height: 100, imageX: 50, imageY: 50 } }, texts: coverTexts(work.data?.title ?? '') } });
              setActiveId(added.id);
              return;
            }
            // A new plate falls at the end of the prose until it is placed.
            const added = await editorialApi.addWorkPage(workId, '', plated ? paragraphs : undefined);
            if (plated) await editorialApi.addWorkPanel(added.id);
            setActiveId(added.id);
          }, root ? 'A cover added. Drop its picture into the frame and dress the title.' : `A ${leaf} added at the end.`); }}
        >
          <FontAwesomeIcon icon={faPlus} aria-hidden="true" />
          {root ? ' New cover' : book ? ' New spread' : plated ? ' New plate' : ' New page'}
        </button>
      </ViewBar>

      {said && <p className="editorial-board__said" role="status">{said}</p>}

      {/* Where the reading stops for a picture. Asked of the whole part, and
          answered as placements, so it sits above the plates rather than on
          any one of them. */}
      {plated && <section className="page-studio__plates" aria-label="Where the pictures fall">
        <div className="page-studio__plates-head">
          <p>{paragraphs
            ? `${paragraphs} ${paragraphs === 1 ? 'passage' : 'passages'} of prose · ${pages.length
              ? `${pages.length} ${pages.length === 1 ? 'plate' : 'plates'} placed in ${pages.length === 1 ? 'it' : 'them'}`
              : 'no plates yet'}`
            : 'No prose in this chapter yet. Write it, and the pictures can be placed into it.'}</p>
          {forWork.some((r) => !r.payload?.proposed)
            ? <span className="editorial-field__drafting">Reading the chapter…</span>
            : <Collaborate
              label="Where do the pictures go?"
              disabled={busy || paragraphs === 0}
              about={{ kind: 'work', id: workId, fields: ['plates'] }}
              onAsk={async (brief) => {
                await editorialApi.askForWorkPlates(universeId, workId, brief || undefined);
                setSaid('Asked where this chapter stops for a picture. The plates arrive here to accept or refuse.');
                asked.retry();
              }}
            />}
        </div>
        {forWork.filter((r) => r.payload?.proposed).map((row) => <Proposal
          key={row.id}
          request={row}
          labelFor={() => 'Plates'}
          acceptLabel="Place these plates"
          acceptedMessage="The plates are placed. Compose and draw each one below."
          render={(proposed) => <ol className="editorial-board__proposed">
            {((proposed as unknown as { plates?: ProposedPlate[] }).plates ?? []).map((plate, i) => (
              <li key={`${row.id}-${i}`} className="editorial-board__proposed-panel">
                <span className="editorial-board__framing">
                  {plate.afterParagraph === 0 ? 'Before the first passage' : `After passage ${plate.afterParagraph}`}
                </span>
                {plate.note && <p className="editorial-board__page-note">{plate.note}</p>}
                {(plate.panels ?? []).map((p, at) => <p key={`${row.id}-${i}-${at}`} className="editorial-board__drawn">
                  {p.framing ? `${p.framing}. ` : ''}{p.description}
                </p>)}
              </li>
            ))}
          </ol>}
          onAccept={async (proposed) => {
            // In the order they were proposed, each becoming a real plate with
            // its own illustrations, the way accepted panels become panels.
            for (const plate of (proposed as unknown as { plates?: ProposedPlate[] }).plates ?? []) {
              const page = await editorialApi.addWorkPage(workId, plate.note ?? '', plate.afterParagraph);
              for (const panel of plate.panels ?? []) await editorialApi.addWorkPanel(page.id, panel);
            }
          }}
          onChanged={() => { board.retry(); asked.retry(); }}
          onSaid={setSaid}
        />)}
      </section>}

      <div className="page-studio">
        <nav className="page-studio__rail" aria-label={plated ? 'Chapter plates' : 'Chapter pages'}>
          <div className="page-studio__rail-heading">{plated && !book ? 'Plates' : 'Pages'} <span>{pages.length}</span></div>
          {pages.map((page, i) => <div key={page.id} className="page-studio__rail-item">
            <button type="button"
              className={`editorial-button editorial-button--ghost page-studio__thumbnail${activePage?.id === page.id ? ' is-selected' : ''}`}
              aria-label={`Go to ${leaf} ${page.pageNumber}`} aria-current={activePage?.id === page.id ? 'page' : undefined}
              onClick={() => { if (page.id !== activePage?.id && leaveDesign()) { setActiveId(page.id); setEditing(null); } }}>
              <PageCanvas page={page} design={designFor(page.design, { plated, book })} pictures={drawnFor} miniature preview />
              <span>{isCover(page.design) ? 'Cover' : page.design?.format === 'spread' ? 'Spread' : plated && !book ? 'Plate' : 'Page'} {String(page.pageNumber).padStart(2, '0')}<small>{isCover(page.design) ? 'opens the work' : plated
                ? page.afterParagraph == null ? 'unplaced' : `after ${page.afterParagraph}`
                : `${page.panels.length} panels`}</small></span>
            </button>
            {/* Its place in the order, and the way to be rid of it: on the
                rail, where the plates are, rather than only in the script view. */}
            <div className="page-studio__rail-tools">
              <button type="button" className="editorial-button editorial-button--icon" aria-label={`Move ${leaf} ${page.pageNumber} up`} title="Move up"
                disabled={busy || i === 0} onClick={() => void reorderPages(i, i - 1)}>
                <FontAwesomeIcon icon={faChevronUp} aria-hidden="true" />
              </button>
              <button type="button" className="editorial-button editorial-button--icon" aria-label={`Move ${leaf} ${page.pageNumber} down`} title="Move down"
                disabled={busy || i === pages.length - 1} onClick={() => void reorderPages(i, i + 1)}>
                <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" />
              </button>
              <DeleteRecord
                what={leaf}
                name={`${leaf} ${page.pageNumber}${page.panels.some((p) => drawnFor(p.id).length) ? ', and its picture stays in the media library' : ''}`}
                muted
                onDelete={() => editorialApi.deleteWorkPage(page.id)}
                onDeleted={() => { if (activeId === page.id) setActiveId(null); setEditing(null); board.retry(); }}
                onSaid={setSaid}
              />
            </div>
          </div>)}
          <button type="button" className="editorial-button editorial-button--secondary" disabled={busy}
            onClick={() => { if (leaveDesign()) void run(async () => {
              const added = await editorialApi.addWorkPage(workId, '', plated ? paragraphs : undefined);
              // A plate holds one illustration, so it comes with its frame.
              if (plated) await editorialApi.addWorkPanel(added.id);
              setActiveId(added.id);
            }, `New ${leaf} added.`); }}>{book ? '+ Add spread' : plated ? '+ Add plate' : '+ Add page'}</button>
          {book && !root && <button type="button" className="editorial-button editorial-button--secondary" disabled={busy}
            title="A single page, one side of a spread: two of these face each other in the printed book"
            onClick={() => { if (leaveDesign()) void run(async () => {
              const added = await editorialApi.addWorkPage(workId, '');
              await editorialApi.addWorkPanel(added.id);
              await editorialApi.updateWorkPage(added.id, { design: { ...BOOK_DESIGN, format: 'page', preset: 'page-full' } });
              setActiveId(added.id);
            }, 'A single page added.'); }}>+ Add single page</button>}
          {/* The words of the work, laid out: each passage of this part on a page
              or spread of its own, or, from the story, each part on one. A single
              page is one side of a spread, so pages face each other two by two. */}
          {book && !root && prose.length > 0 && (['page', 'spread'] as const).map((as) => <button key={as} type="button" className="editorial-button editorial-button--secondary" disabled={busy}
            title={as === 'page' ? 'One single page for each passage of this part, the picture above its words; pages face each other two to a spread' : 'One spread for each passage of this part, its words on the right page and room for a picture on the left'}
            onClick={() => { if (leaveDesign() && window.confirm(`Make ${prose.length} ${prose.length === 1 ? as : `${as}s`}, one for each passage of the words?`)) void run(async () => {
              let last: { id: string } | null = null;
              for (const text of prose) last = await pageOfWords(workId, text, as);
              if (last) setActiveId(last.id);
            }, `${prose.length} ${prose.length === 1 ? as : `${as}s`} made from the words. Drop a picture into each.`); }}>{as === 'page' ? '+ A page for each passage' : '+ A spread for each passage'}</button>)}
          {book && root && (order?.pages.length ?? 0) > 0 && (['page', 'spread'] as const).map((as) => <button key={as} type="button" className="editorial-button editorial-button--secondary" disabled={busy}
            title={as === 'page' ? 'One single page on each part of the story that has words and no page yet, the picture above its words; the pages face each other two to a spread, so fourteen parts make seven' : 'One spread on each part of the story that has words and no page yet, its words on the right page and room for a picture on the left'}
            onClick={() => { if (leaveDesign()) void run(async () => {
              const parts = await partsWithoutSpreads();
              if (!parts.length) throw new Error('Every part with words has a page already.');
              for (const part of parts) await pageOfWords(part.id, part.text, as);
              return parts;
            }, (parts) => `${parts.length} ${parts.length === 1 ? as : `${as}s`} made: ${parts.map((p) => p.title).join(', ')}. Open each part in the studio to drop its picture in.`); }}>{as === 'page' ? '+ A page for each part' : '+ A spread for each part'}</button>)}
        </nav>
        <main className="page-studio__main">
          <div className="page-studio__view-tabs">
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={view === 'design'} onClick={() => setView('design')}>Design</button>
            <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={view === 'script'} onClick={() => { if (view !== 'script' && leaveDesign()) setView('script'); }}>Script & collaboration</button>
            <span>Compose the page. Tell the story.</span>
          </div>
          {activePage ? view === 'design' ? <PageDesigner key={activePage.id}
            page={activePage} pictures={drawnFor} busy={busy} onDirty={setLayoutDirty} onImport={importImage}
            plated={plated} book={book || isCover(activePage.design)} paragraphs={paragraphs} universeId={universeId} prose={prose}
            onShapeAll={async (shape) => {
              // Every page of the work takes the shape; its frames and words stay.
              await run(async () => {
                for (const p of pages) {
                  await editorialApi.updateWorkPage(p.id, { design: { ...designFor(p.design, { plated, book }), format: shape.format, size: shape.size } });
                }
              }, `Every ${leaf} is now ${shape.format === 'custom' && shape.size ? `${shape.size.width} by ${shape.size.height}` : shape.format}.`);
            }}
            openOn={wanted === activePage.id ? activePage.panels[0]?.id ?? null : null}
            onPlace={(at) => void run(
              () => editorialApi.updateWorkPage(activePage.id, { afterParagraph: at }),
              at === null ? 'The plate is no longer placed in the prose.'
                : at === 0 ? 'The plate opens the chapter.'
                  : `The plate falls after passage ${at}.`,
            )}
            onChanged={board.retry}
            onAddPanel={() => void run(() => editorialApi.addWorkPanel(activePage.id), 'A panel added. The page has reflowed to fit.')}
            renderPanel={(id) => {
              const panel = activePage.panels.find((p) => p.id === id)!;
              return <Panel onImport={importImage} key={panel.id} panel={panel} busy={busy} open={editing === panel.id}
                onEdit={() => setEditing(editing === panel.id ? null : panel.id)} onRun={run}
                universeId={universeId} workId={workId} pageId={activePage.id}
                asked={forPanel(panel.id)} pictures={drawnFor(panel.id)} onAsked={asked.retry}
                onChanged={() => { board.retry(); asked.retry(); media.retry(); }} onSaid={setSaid} />;
            }} /> : <ol className="editorial-board__pages page-studio__script"><Page
              key={activePage.id} page={activePage} busy={busy} onImport={importImage} editing={editing} onEdit={setEditing}
              onRun={run} universeId={universeId} workId={workId} asked={forPage(activePage.id)}
              askedFor={forPanel} drawnFor={drawnFor} onAsked={asked.retry}
              onChanged={() => { board.retry(); asked.retry(); media.retry(); }} onSaid={setSaid}
            /></ol> : <div className="page-studio__empty"><span className="page-designer__eyebrow">Your story, frame by frame</span><h1>Start with a blank page.</h1><p>Add your first page, choose a layout, and give every moment room to unfold.</p><button type="button" className="editorial-button" disabled={busy} onClick={() => void run(() => editorialApi.addWorkPage(workId), 'Your first page is ready.')}>+ Create first page</button></div>}
        </main>
      </div>
    </div>
  );
}

/** A plate as the agent proposes it: where it falls, and what is on it. */
interface ProposedPlate {
  afterParagraph: number;
  note?: string;
  panels?: Partial<WorkPanel>[];
}

function Page({
  page, busy, editing, onEdit, onRun, universeId, workId, asked, askedFor, drawnFor,
  onAsked, onChanged, onSaid, onImport,
}: {
  page: WorkPage;
  busy: boolean;
  editing: string | null;
  onEdit: (id: string | null) => void;
  onRun: (what: () => Promise<unknown>, done: string) => Promise<void>;
  universeId: string;
  workId: string;
  /** What has been asked of this page: being drawn, or proposed and waiting. */
  asked: CanonRequest[];
  /** What has been asked of one panel: its own writing, and its own drawing. */
  askedFor: (panelId: string) => CanonRequest[];
  /** The pictures kept for one panel. */
  drawnFor: (panelId: string) => MediaAsset[];
  onAsked: () => void;
  onChanged: () => void;
  onSaid: (s: string) => void;
  onImport: (id: string, files: File[]) => Promise<void>;
}) {
  const drafting = asked.some((r) => !r.payload?.proposed);
  const proposals = asked.filter((r) => r.payload?.proposed);
  return (
    <li className="editorial-board__page">
      <div className="editorial-board__page-head">
        <h2 className="editorial-board__page-number">{`Page ${page.pageNumber}`}</h2>
        {page.note && <p className="editorial-board__page-note">{page.note}</p>}
        <span className="editorial-board__page-actions">
          {/* What is drawn on this page, proposed a page at a time: an artist
              is handed a page, not a chapter. */}
          {drafting ? (
            <span className="editorial-field__drafting">Drawing the page…</span>
          ) : (
            <Collaborate
              label="Collaborate"
              about={{ kind: 'work', id: workId, fields: ['panels'] }}
              onAsk={async (brief) => {
                await editorialApi.askForWorkPanels(universeId, workId, page.id, brief || undefined);
                onSaid(`Asked what is drawn on page ${page.pageNumber}. The panels arrive here to accept or refuse.`);
                onAsked();
              }}
            />
          )}
          <button
            type="button"
            className="editorial-link"
            disabled={busy}
            onClick={() => void onRun(
              () => editorialApi.addWorkPanel(page.id, { description: '' }),
              'A panel added to the page.',
            )}
          >
            Add a panel
          </button>
          <button
            type="button"
            className="editorial-link editorial-link--discard"
            disabled={busy}
            onClick={() => void onRun(() => editorialApi.deleteWorkPage(page.id), 'The page is gone.')}
          >
            Delete the page
          </button>
        </span>
      </div>

      {proposals.map((row) => (
        <Proposal
          key={row.id}
          request={row}
          labelFor={() => 'Panels'}
          acceptLabel="Put these panels on the page"
          acceptedMessage={`Page ${page.pageNumber} drawn.`}
          render={(proposed) => (
            <ol className="editorial-board__proposed">
              {((proposed as unknown as { panels?: WorkPanel[] }).panels ?? []).map((p, i) => (
                <li key={`${row.id}-${i}`} className="editorial-board__proposed-panel">
                  {p.framing && <span className="editorial-board__framing">{p.framing}</span>}
                  <p className="editorial-board__drawn">{p.description}</p>
                  {p.caption && <p className="editorial-board__caption">{p.caption}</p>}
                  {(p.dialogue ?? []).map((d, at) => (
                    <p key={`${row.id}-${i}-${at}`} className="editorial-board__proposed-line">
                      <span className="editorial-board__proposed-speaker">{d.speaker}</span>
                      {` ${d.line}`}
                    </p>
                  ))}
                  {(p.sfx ?? []).length > 0 && <p className="editorial-board__sfx">{(p.sfx ?? []).join(' · ')}</p>}
                </li>
              ))}
            </ol>
          )}
          onAccept={async (proposed) => {
            // Accepted in order, each becoming a real panel after the last, the
            // way accepted parts become real parts.
            for (const panel of (proposed as unknown as { panels?: WorkPanel[] }).panels ?? []) {
              await editorialApi.addWorkPanel(page.id, panel);
            }
          }}
          onChanged={onChanged}
          onSaid={onSaid}
        />
      ))}

      <ol className="editorial-board__panels">
        {page.panels.map((panel) => (
          <Panel
            key={panel.id}
            panel={panel}
            onImport={onImport}
            busy={busy}
            open={editing === panel.id}
            onEdit={() => onEdit(editing === panel.id ? null : panel.id)}
            onRun={onRun}
            universeId={universeId}
            workId={workId}
            pageId={page.id}
            asked={askedFor(panel.id)}
            pictures={drawnFor(panel.id)}
            onAsked={onAsked}
            onChanged={onChanged}
            onSaid={onSaid}
          />
        ))}
        {page.panels.length === 0 && (
          <li className="editorial-board__empty">Nothing drawn on this page yet.</li>
        )}
      </ol>
    </li>
  );
}

function Panel({
  panel, busy, open, onEdit, onRun, universeId, workId, pageId, asked, pictures,
  onAsked, onChanged, onSaid, onImport,
}: {
  panel: WorkPanel;
  busy: boolean;
  open: boolean;
  onEdit: () => void;
  onRun: (what: () => Promise<unknown>, done: string) => Promise<void>;
  universeId: string;
  workId: string;
  pageId: string;
  /** What has been asked of this panel alone. */
  asked: CanonRequest[];
  /** What has been kept as a picture of it. */
  pictures: MediaAsset[];
  onAsked: () => void;
  onChanged: () => void;
  onSaid: (s: string) => void;
  onImport: (id: string, files: File[]) => Promise<void>;
}) {
  const [draft, setDraft] = useState(panel);
  const [dialogueText, setDialogueText] = useState(panel.dialogue.map((d) => `${d.speaker}: ${d.line}`).join('\n'));
  const [sfxText, setSfxText] = useState(panel.sfx.join(', '));
  const edit = () => {
    setDraft(panel);
    setDialogueText(panel.dialogue.map((d) => `${d.speaker}: ${d.line}`).join('\n'));
    setSfxText(panel.sfx.join(', '));
    onEdit();
  };
  const writing = asked.some((r) => r.artifactType !== 'panel_image_request' && !r.payload?.proposed);
  const written = asked.filter((r) => r.artifactType !== 'panel_image_request' && r.payload?.proposed);

  const save = () => onRun(async () => {
    await editorialApi.updateWorkPanel(panel.id, {
      framing: draft.framing,
      description: draft.description,
      caption: draft.caption,
      dialogue: dialogueText.split('\n').filter((l) => l.trim()).map((l) => {
        const at = l.indexOf(':');
        return at < 0 ? { speaker: '', line: l.trim() } : { speaker: l.slice(0, at).trim(), line: l.slice(at + 1).trim() };
      }),
      sfx: sfxText.split(',').map((s) => s.trim()).filter(Boolean),
    });
    onEdit();
  }, `Panel ${panel.panelNumber} changed.`);

  return (
    <li className="editorial-board__panel">
      <div className="editorial-board__panel-head">
        <span className="editorial-board__panel-number">{panel.panelNumber}</span>
        {panel.framing && <span className="editorial-board__framing">{panel.framing}</span>}
        <button type="button" className="editorial-link" onClick={edit}>
          {open ? 'Cancel edit' : 'Edit'}
        </button>
      </div>

      {/* A panel is the unit the work is made in, so it is the unit that can
          be asked about and drawn: what is in this frame is a better brief for
          a picture than a chapter or a character sheet. */}
      <div className="editorial-board__panel-asks">
        {writing ? (
          <span className="editorial-field__drafting">Writing…</span>
        ) : (
          <Collaborate
            about={{ kind: 'work', id: workId, fields: ['panel'] }}
            onFiled={onAsked}
            onAsk={async (brief) => {
              await editorialApi.askForPanel(universeId, workId, pageId, panel.id, brief || undefined);
              onSaid(`Asked about panel ${panel.panelNumber}. It arrives here to accept or refuse.`);
              onAsked();
            }}
          />
        )}
      </div>

      <PanelArtwork panel={panel} universeId={universeId} asked={asked} pictures={pictures}
        busy={busy} onImport={(files) => onImport(panel.id, files)} onAsked={onAsked} onChanged={onChanged} onSaid={onSaid} />

      {written.map((row) => (
        <Proposal
          key={row.id}
          request={row}
          labelFor={() => `Panel ${panel.panelNumber}`}
          acceptLabel="Put it in the panel"
          acceptedMessage={`Panel ${panel.panelNumber} changed.`}
          render={(proposed) => {
            const one = ((proposed as unknown as { panels?: WorkPanel[] }).panels ?? [])[0];
            if (!one) return <p className="editorial-board__drawn">Nothing proposed.</p>;
            return (
              <div className="editorial-board__proposed-panel">
                {one.framing && <span className="editorial-board__framing">{one.framing}</span>}
                <p className="editorial-board__drawn">{one.description}</p>
                {one.caption && <p className="editorial-board__caption">{one.caption}</p>}
                {(one.dialogue ?? []).map((d, at) => (
                  <p key={`${row.id}-${at}`} className="editorial-board__proposed-line">
                    <span className="editorial-board__proposed-speaker">{d.speaker}</span>
                    {` ${d.line}`}
                  </p>
                ))}
                {(one.sfx ?? []).length > 0 && <p className="editorial-board__sfx">{(one.sfx ?? []).join(' · ')}</p>}
              </div>
            );
          }}
          onAccept={async (proposed) => {
            // Onto this panel, not beside it: one frame was asked for.
            const one = ((proposed as unknown as { panels?: WorkPanel[] }).panels ?? [])[0];
            if (one) await editorialApi.updateWorkPanel(panel.id, one);
          }}
          onChanged={onChanged}
          onSaid={onSaid}
        />
      ))}

      {open ? (
        <div className="editorial-board__edit">
          <label className="editorial-board__label" htmlFor={`framing-${panel.id}`}>Framing</label>
          <input
            id={`framing-${panel.id}`}
            className="editorial-field__input"
            value={draft.framing}
            placeholder="Wide, medium, close"
            onChange={(e) => setDraft({ ...draft, framing: e.target.value })}
          />

          <label className="editorial-board__label" htmlFor={`drawn-${panel.id}`}>What is drawn</label>
          <textarea
            id={`drawn-${panel.id}`}
            className="editorial-field__input"
            rows={3}
            value={draft.description}
            onChange={(e) => setDraft({ ...draft, description: e.target.value })}
          />

          <label className="editorial-board__label" htmlFor={`caption-${panel.id}`}>Caption</label>
          <textarea
            id={`caption-${panel.id}`}
            className="editorial-field__input"
            rows={2}
            value={draft.caption}
            onChange={(e) => setDraft({ ...draft, caption: e.target.value })}
          />

          <label className="editorial-board__label" htmlFor={`dialogue-${panel.id}`}>
            Dialogue, one line each as SPEAKER: what they say
          </label>
          <textarea
            id={`dialogue-${panel.id}`}
            className="editorial-field__input"
            rows={3}
            value={dialogueText}
            onChange={(e) => setDialogueText(e.target.value)}
          />

          <label className="editorial-board__label" htmlFor={`sfx-${panel.id}`}>Sound, separated by commas</label>
          <input
            id={`sfx-${panel.id}`}
            className="editorial-field__input"
            value={sfxText}
            onChange={(e) => setSfxText(e.target.value)}
          />

          <div className="editorial-field__actions">
            <button type="button" className="editorial-button editorial-button--secondary" disabled={busy} onClick={() => void save()}>
              Keep the changes
            </button>
            <button type="button" className="editorial-link" onClick={() => { setDraft(panel); onEdit(); }}>
              Never mind
            </button>
            <button
              type="button"
              className="editorial-link editorial-link--discard"
              disabled={busy}
              onClick={() => void onRun(
                () => editorialApi.deleteWorkPanel(panel.id),
                `Panel ${panel.panelNumber} is gone.`,
              )}
            >
              Delete the panel
            </button>
          </div>
        </div>
      ) : (
        <>
          <p className="editorial-board__drawn">{panel.description || 'Nothing drawn yet.'}</p>
          {panel.caption && <p className="editorial-board__caption">{panel.caption}</p>}
          {panel.dialogue.length > 0 && (
            <dl className="editorial-board__dialogue">
              {panel.dialogue.map((line, i) => (
                <div key={`${panel.id}-${i}`} className="editorial-board__line">
                  <dt>{line.speaker}</dt>
                  <dd>{line.line}</dd>
                </div>
              ))}
            </dl>
          )}
          {panel.sfx.length > 0 && (
            <p className="editorial-board__sfx">{panel.sfx.join(' · ')}</p>
          )}
        </>
      )}
    </li>
  );
}
