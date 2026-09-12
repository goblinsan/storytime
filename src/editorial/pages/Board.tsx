import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faPlus } from '@fortawesome/free-solid-svg-icons';
import { editorialApi, type CanonRequest, type MediaAsset, type WorkPage, type WorkPanel } from '../api';
import Collaborate from '../components/Collaborate';
import Proposal from '../components/Proposal';
import { useAsync, useRefreshOnFiled, useRefreshWhile } from '../useAsync';
import { ErrorState, LoadingState } from '../components/StateViews';
import { formName } from '../workFormats';
import { themeStyle } from '../themes';
import { universeSectionPath } from '../paths';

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
  useRefreshWhile((asked.data ?? []).some((r) => !r.payload?.proposed), asked.retry);
  // Polling only looks again while something already fetched is unanswered,
  // so anything a thread files after that fetch is in neither. The thread
  // says when it files; this is the page hearing it.
  useRefreshOnFiled(asked.retry);
  const board = useAsync((signal) => editorialApi.listWorkPages(workId, signal), [workId]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const pages = board.data?.pages ?? [];
  const panels = pages.reduce((n, p) => n + p.panels.length, 0);
  // A page's own asks; a panel's are read off the same list by its id.
  const forPage = (pageId: string) => (asked.data ?? [])
    .filter((r) => (r.payload as { pageId?: string; panelId?: string }).pageId === pageId
      && !(r.payload as { panelId?: string }).panelId);
  const forPanel = (panelId: string) => (asked.data ?? [])
    .filter((r) => (r.payload as { panelId?: string }).panelId === panelId);
  const drawnFor = (panelId: string) => (media.data ?? [])
    .filter((a) => a.subject?.type === 'panel' && String(a.subject.id) === panelId);

  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setSaid(null);
    try {
      await what();
      setSaid(done);
      board.retry();
    } catch (e) {
      setSaid(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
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
      <header className="editorial-board__head">
        <Link
          className="editorial-button editorial-button--icon"
          to={`${universeSectionPath(universeId, 'works')}?open=${encodeURIComponent(workId)}`}
          aria-label="Back to works"
        >
          <FontAwesomeIcon icon={faArrowLeft} aria-hidden="true" />
        </Link>
        <div className="editorial-board__title">{work.data?.title ?? 'Pages'}</div>
        <div className="editorial-board__meta">
          {[formName(work.data?.type), `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}`,
            `${panels} ${panels === 1 ? 'panel' : 'panels'}`].filter(Boolean).join(' · ')}
        </div>
        <button
          type="button"
          className="editorial-button editorial-button--secondary"
          disabled={busy}
          onClick={() => void run(() => editorialApi.addWorkPage(workId), 'A page added at the end.')}
        >
          <FontAwesomeIcon icon={faPlus} aria-hidden="true" />
          {' New page'}
        </button>
      </header>

      {said && <p className="editorial-board__said" role="status">{said}</p>}

      {pages.length === 0 ? (
        <p className="editorial-board__nothing">
          {'No pages yet. A chapter written as a script becomes pages the first time this is opened; '
            + 'until then, add a page and put panels on it.'}
        </p>
      ) : (
        <ol className="editorial-board__pages">
          {pages.map((page) => (
            <Page
              key={page.id}
              page={page}
              busy={busy}
              editing={editing}
              onEdit={setEditing}
              onRun={run}
              universeId={universeId}
              workId={workId}
              asked={forPage(page.id)}
              askedFor={forPanel}
              drawnFor={drawnFor}
              onAsked={asked.retry}
              onChanged={() => { board.retry(); asked.retry(); media.retry(); }}
              onSaid={setSaid}
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function Page({
  page, busy, editing, onEdit, onRun, universeId, workId, asked, askedFor, drawnFor,
  onAsked, onChanged, onSaid,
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
  onAsked, onChanged, onSaid,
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
}) {
  const [draft, setDraft] = useState(panel);
  const [keeping, setKeeping] = useState(false);
  // Sending a drawing back is the whole of working with one: keep or discard
  // is a conversation in which you may only say yes or no, and what you
  // usually want to say is "closer, but from outside".
  const [redrawing, setRedrawing] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const writing = asked.some((r) => r.artifactType !== 'panel_image_request' && !r.payload?.proposed);
  const drawing = asked.some((r) => r.artifactType === 'panel_image_request' && !r.payload?.proposed);
  const written = asked.filter((r) => r.artifactType !== 'panel_image_request' && r.payload?.proposed);
  const drawn = asked.filter((r) => r.artifactType === 'panel_image_request' && r.payload?.proposed);

  const save = () => onRun(async () => {
    await editorialApi.updateWorkPanel(panel.id, {
      framing: draft.framing,
      description: draft.description,
      caption: draft.caption,
      dialogue: draft.dialogue,
      sfx: draft.sfx,
    });
    onEdit();
  }, `Panel ${panel.panelNumber} changed.`);

  return (
    <li className="editorial-board__panel">
      <div className="editorial-board__panel-head">
        <span className="editorial-board__panel-number">{panel.panelNumber}</span>
        {panel.framing && <span className="editorial-board__framing">{panel.framing}</span>}
        <button type="button" className="editorial-link" onClick={onEdit}>
          {open ? 'Done' : 'Edit'}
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
        {drawing ? (
          <span className="editorial-field__drafting">Drawing…</span>
        ) : (
          <button
            type="button"
            className="editorial-link"
            disabled={busy || !panel.description.trim()}
            onClick={async () => {
              await editorialApi.askForPanelPicture(universeId, panel.id);
              onSaid(`Drawing panel ${panel.panelNumber}. Candidates appear here to keep or refuse.`);
              onAsked();
            }}
          >
            Draw it
          </button>
        )}
      </div>

      {pictures.length > 0 && (
        <img
          className="editorial-board__art"
          src={pictures[0].url}
          alt={`Panel ${panel.panelNumber}: ${panel.description.slice(0, 120)}`}
          loading="lazy"
        />
      )}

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

      {drawn.map((row) => (
        <div className="editorial-board__candidates" key={row.id}>
          {((row.payload as { proposed?: { images?: string[] } }).proposed?.images ?? []).map((url, i) => (
            <figure className="editorial-board__candidate" key={url}>
              <img src={url} alt={`Panel ${panel.panelNumber}, drawn (${i + 1})`} loading="lazy" />
              <figcaption>
                <button
                  type="button"
                  className="editorial-button editorial-button--secondary"
                  disabled={keeping}
                  onClick={async () => {
                    setKeeping(true);
                    // The bytes first, then the request: two failures, said
                    // apart, as every other kept picture says them.
                    let kept;
                    try {
                      kept = await editorialApi.keepPanelPicture(universeId, panel.id, url);
                    } catch (e) {
                      onSaid(`Not kept: ${e instanceof Error ? e.message : String(e)}`);
                      setKeeping(false);
                      return;
                    }
                    try {
                      await editorialApi.resolveCanonRequest(row.id, 'accepted');
                    } catch (e) {
                      onSaid(`Kept, but the request is still open: ${e instanceof Error ? e.message : String(e)}`);
                      setKeeping(false);
                      onChanged();
                      return;
                    }
                    onSaid(kept.stored
                      ? `Panel ${panel.panelNumber} drawn.`
                      : 'Kept, but not copied to storage: it still lives only on the machine that drew it.');
                    setKeeping(false);
                    onChanged();
                  }}
                >
                  Keep this one
                </button>
              </figcaption>
            </figure>
          ))}
          {redrawing === row.id ? (
            <form
              className="editorial-drawn__revise"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!note.trim()) return;
                setKeeping(true);
                try {
                  // The same request, asked again: the next attempt is handed
                  // what it drew and what was wrong with it, so it answers
                  // rather than guessing a second time.
                  await editorialApi.reviseDrawing(row, note.trim());
                  onSaid(`Drawing panel ${panel.panelNumber} again, told what to change.`);
                  setRedrawing(null);
                  setNote('');
                  onAsked();
                } catch (err) {
                  onSaid(`Not asked: ${err instanceof Error ? err.message : String(err)}`);
                } finally { setKeeping(false); }
              }}
            >
              <label className="editorial-drawn__label" htmlFor={`redraw-${row.id}`}>
                What to change. The style comes from the work; this is about the frame.
              </label>
              <textarea
                id={`redraw-${row.id}`}
                className="editorial-field__input"
                rows={2}
                autoFocus
                value={note}
                placeholder="Further out, and put him in the frame -- this reads as a ship portrait."
                onChange={(e) => setNote(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape') setRedrawing(null); }}
              />
              <div className="editorial-field__actions">
                <button
                  type="button"
                  className="editorial-button editorial-button--secondary"
                  disabled={keeping || !note.trim()}
                  onClick={(e) => (e.currentTarget.form as HTMLFormElement)?.requestSubmit()}
                >
                  {keeping ? 'Asking…' : 'Draw it again'}
                </button>
                <button type="button" className="editorial-link" onClick={() => setRedrawing(null)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <p className="editorial-drawn__actions">
              <button
                type="button"
                className="editorial-link"
                disabled={keeping}
                onClick={() => { setRedrawing(row.id); setNote(''); }}
              >
                Ask for a revision
              </button>
              <button
                type="button"
                className="editorial-link editorial-link--discard"
                disabled={keeping}
                onClick={async () => {
                  await editorialApi.resolveCanonRequest(row.id, 'rejected');
                  onChanged();
                }}
              >
                Keep none of these
              </button>
            </p>
          )}
        </div>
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
            value={draft.dialogue.map((d) => `${d.speaker}: ${d.line}`).join('\n')}
            onChange={(e) => setDraft({
              ...draft,
              dialogue: e.target.value.split('\n').filter((l) => l.trim()).map((l) => {
                const at = l.indexOf(':');
                return at < 0
                  ? { speaker: '', line: l.trim() }
                  : { speaker: l.slice(0, at).trim(), line: l.slice(at + 1).trim() };
              }),
            })}
          />

          <label className="editorial-board__label" htmlFor={`sfx-${panel.id}`}>Sound, separated by commas</label>
          <input
            id={`sfx-${panel.id}`}
            className="editorial-field__input"
            value={draft.sfx.join(', ')}
            onChange={(e) => setDraft({ ...draft, sfx: e.target.value.split(',').map((s) => s.trim()).filter(Boolean) })}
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
