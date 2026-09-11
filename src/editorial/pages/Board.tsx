import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faArrowLeft, faPlus } from '@fortawesome/free-solid-svg-icons';
import { editorialApi, type WorkPage, type WorkPanel } from '../api';
import { useAsync } from '../useAsync';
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
  const appearance = appearanceNow();
  const board = useAsync((signal) => editorialApi.listWorkPages(workId, signal), [workId]);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  const pages = board.data?.pages ?? [];
  const panels = pages.reduce((n, p) => n + p.panels.length, 0);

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
            />
          ))}
        </ol>
      )}
    </div>
  );
}

function Page({
  page, busy, editing, onEdit, onRun,
}: {
  page: WorkPage;
  busy: boolean;
  editing: string | null;
  onEdit: (id: string | null) => void;
  onRun: (what: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  return (
    <li className="editorial-board__page">
      <div className="editorial-board__page-head">
        <h2 className="editorial-board__page-number">{`Page ${page.pageNumber}`}</h2>
        {page.note && <p className="editorial-board__page-note">{page.note}</p>}
        <span className="editorial-board__page-actions">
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

      <ol className="editorial-board__panels">
        {page.panels.map((panel) => (
          <Panel
            key={panel.id}
            panel={panel}
            busy={busy}
            open={editing === panel.id}
            onEdit={() => onEdit(editing === panel.id ? null : panel.id)}
            onRun={onRun}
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
  panel, busy, open, onEdit, onRun,
}: {
  panel: WorkPanel;
  busy: boolean;
  open: boolean;
  onEdit: () => void;
  onRun: (what: () => Promise<unknown>, done: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState(panel);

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
