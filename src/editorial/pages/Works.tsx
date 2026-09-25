import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faChevronDown, faChevronUp } from '@fortawesome/free-solid-svg-icons';
import Collaborate from '../components/Collaborate';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  editorialApi, type CanonRequest, type WorkDraft, type WorkInDepth,
} from '../api';
import { inOrder } from '../workTree';
import { useAsync, useRefreshWhile } from '../useAsync';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import Surface from '../components/Surface';
import SurfaceMasthead from '../components/SurfaceMasthead';
import BackToList from '../components/BackToList';
import NewRecord from '../components/NewRecord';
import NewWork from '../components/NewWork';
import RecordTitle from '../components/RecordTitle';
import Proposal from '../components/Proposal';
import PageCanvas from '../components/PageCanvas';
import { COVER_DESIGN, coverTexts, designFor, isCover } from '../pageDesign';
import { useNavigate } from 'react-router-dom';
import { DeleteCanon } from '../components/DeleteRecord';
import DeleteRecord from '../components/DeleteRecord';
import RecordSections, { type RecordGroup, type RecordSpec } from '../components/RecordSections';
import { WORK_FORMATS, audienceLabel, contentName, formName, formatLabel, hasPages, isReadable } from '../workFormats';
import { boardPath, printPath, readerPath, type UniverseSection, universeSectionPath } from '../paths';
import PublishControl from '../components/PublishControl';

/**
 * Where everything is put together.
 *
 * Every other surface keeps a kind of canon. This one keeps the tellings made
 * FROM it, and a telling has a shape the others do not: it is made of parts,
 * in order, and the parts are made of prose that has to follow from the part
 * before. So the library is a tree -- a work and what it is made of -- and the
 * part you open knows where it sits.
 *
 * COLLABORATING HERE COMPOSES
 * On a work, Collaborate asks what it is made of, and accepting the answer
 * makes the parts. On a part, it writes the prose -- handed the last lines of
 * the part before, so the first sentence follows from them, and what the next
 * part is meant to be, so this one arrives there. Every answer is a proposal
 * like any other: put it in force, ask for a revision, or refuse it.
 *
 * The chapters of "The Harrowed Veil" were six unrelated rows in a flat list.
 * Which work a part belongs to was written into a JSON blob and nothing read
 * it; it is a column now, and the tree is drawn from it.
 */

/** What a work that stands alone is made of on the page. */
const WORK_PARTS: RecordGroup[] = [
  { title: 'What it is', keys: ['description'] },
];

/**
 * What a part is made of: what happens in it, then the prose itself. The prose
 * starts folded, because a chapter is nine thousand words and opening it by
 * default buries everything after it; the reader is one link away.
 */
const PART_PARTS: RecordGroup[] = [
  { title: 'What happens', keys: ['description'] },
  { title: 'The prose', keys: ['content'], startClosed: true },
];

const WORK_FIELDS: RecordSpec[] = [
  {
    key: 'description',
    label: 'In brief',
    hint: 'Whose story it is, what is at stake, and what shape it takes.',
  },
];

/**
 * What the author asked of an adaptation, held to by every part it writes.
 *
 * It was written once, in the New work dialog, and then kept where nothing
 * could show it or change it -- so a work reworked into a different story went
 * on being written to the brief of the story it used to be. The author's words,
 * never the agent's: it is the instruction, not something to be proposed.
 */
const ADAPTATION_FIELD: RecordSpec = {
  key: 'adaptation',
  label: 'What it holds to',
  rows: 5,
  noAgent: true,
  hint: 'Said to the agent for every part it writes: whose story this is now, what it keeps, and what it changes.',
};

const PART_FIELDS: RecordSpec[] = [
  {
    key: 'description',
    label: 'In brief',
    hint: 'What happens in this part, in order, and where it leaves things.',
  },
  {
    key: 'content',
    label: 'The prose',
    rows: 24,
    hint: 'The part itself. Collaborate composes it from what happens, following on from the part before.',
  },
];

/**
 * How a work's pictures are drawn. The style belongs to the work -- a graphic
 * novel is inked, the story it adapts was painted -- and the universe draws in
 * the style of its active work, so choosing a work for pictures is what makes
 * the next portrait of a character come out in it.
 */
const PICTURE_FIELDS: RecordSpec[] = [
  { key: 'imageStyle', label: 'Image style', rows: 4, hint: '' },
  {
    key: 'imageStyleNegative',
    label: 'Kept out of the pictures',
    rows: 2,
    hint: 'What no picture should look like, as a short list: photographic, gore, text in the frame.',
  },
];
const PICTURE_KEYS = new Set(PICTURE_FIELDS.map((f) => f.key));

/**
 * Past a few hundred words a part is written, and Collaborate on its prose
 * REVISES it rather than composing it again: the agent is handed all of it,
 * paragraphs intact, and the proposal shows what it changed against what was
 * there. The work's own Collaborate leaves written prose alone; a chapter is
 * rewritten only when that is what was asked, from the prose itself.
 */
const WRITTEN = 300;

/** A work's revisable fields as they stand now, for putting a proposal in force onto them. */
const currentFieldsOf = async (workId: string): Promise<Record<string, string>> => {
  const w = await editorialApi.getWork(workId);
  return { content: w.content ?? '', description: w.description ?? '' };
};
const WRITTEN_HINT = 'Written. Edit it directly, or Collaborate to have it revised: '
  + 'the revision arrives as a proposal showing what it changed.';

/** Where a piece of canon a work draws on lives in the site. */
const CANON_SURFACE: Record<string, { section: UniverseSection; param: string }> = {
  character: { section: 'characters', param: 'who' },
  location: { section: 'geography', param: 'place' },
  faction: { section: 'societies', param: 'open' },
  creature: { section: 'bestiary', param: 'open' },
  bestiary: { section: 'bestiary', param: 'open' },
  event: { section: 'timeline', param: 'open' },
  timeline_event: { section: 'timeline', param: 'open' },
  technology: { section: 'technologies', param: 'open' },
};

const inWords = (raw: string) => raw.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export default function Works() {
  const { id: universeId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const openId = params.get('open');
  const [said, setSaid] = useState<string | null>(null);
  // Which works are open in the library. Shut by default, as every other tree
  // on this site is: a story with five chapters is one line until you ask for
  // its chapters.
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const [filing, setFiling] = useState(false);

  const universe = useAsync((s) => editorialApi.getUniverse(universeId, s), [universeId]);
  const index = useAsync((s) => editorialApi.listWorkTree(universeId, s), [universeId]);
  const tree = useMemo(() => inOrder(index.data?.works ?? []), [index.data]);

  const workId = openId ?? tree[0]?.id ?? null;
  const open = useAsync<WorkInDepth | null>(
    (s) => (workId ? editorialApi.getWorkInDepth(workId, s) : Promise.resolve(null)),
    [workId],
  );

  const requests = useAsync((s) => editorialApi.listWorkDrafts(universeId, s), [universeId]);
  const live = useMemo(
    () => (requests.data ?? []).filter((r) => r.status === 'generated'),
    [requests.data],
  );
  const outstanding = useMemo(() => live.some((r) => !r.payload?.proposed), [live]);
  useRefreshWhile(outstanding, requests.retry);

  const set = useCallback((next: Record<string, string>) => {
    const merged = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === '') merged.delete(k); else merged.set(k, v);
    }
    setParams(merged);
  }, [params, setParams]);

  const recordPane = useRef<HTMLDivElement>(null);
  const chosenBefore = useRef(false);
  useEffect(() => {
    if (recordPane.current) recordPane.current.scrollTop = 0;
  }, [workId]);
  const loadedId = open.data?.work.id ?? null;
  useEffect(() => {
    if (!loadedId) return;
    if (!chosenBefore.current) { chosenBefore.current = true; return; }
    recordPane.current
      ?.querySelector<HTMLElement>('.editorial-place-head .editorial-section-title')
      ?.focus();
  }, [loadedId]);

  const reload = useCallback(() => {
    open.retry();
    index.retry();
    requests.retry();
  }, [open, index, requests]);

  const drafting = useMemo(() => {
    const claimed = new Set<string>();
    for (const row of live) {
      const p = row.payload as { workId?: string; fields?: string[] };
      if (row.payload?.proposed || p.workId !== workId) continue;
      for (const f of p.fields ?? []) claimed.add(f);
    }
    return claimed;
  }, [live, workId]);

  const askForCanon = async (fields: string[], brief?: string) => {
    if (!workId || filing || !fields.length) return;
    const revising = fields.includes('content') && (open.data?.work.words ?? 0) > WRITTEN;
    setFiling(true);
    setSaid(null);
    let filed = 0;
    try {
      for (const field of fields) {
        await editorialApi.askForWorkCanon(universeId, workId, [field], brief || undefined, {
          revise: field === 'content' && revising,
        });
        filed += 1;
      }
      setSaid(revising
        ? 'Revising. The revision arrives below as a proposal, showing what it changed.'
        : fields.includes('content')
        ? 'Composing. The prose arrives below as a proposal when it is written.'
        : 'Asked. The proposal arrives below when it is written.');
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      setSaid(filed ? `Asked for ${filed} of ${fields.length}; the next one failed: ${why}` : `Not asked: ${why}`);
    } finally {
      setFiling(false);
      requests.retry();
    }
  };

  if (index.status === 'loading') {
    return <Surface name="works"><LoadingState label="Reading the library…" /></Surface>;
  }
  if (index.status === 'error') {
    return (
      <Surface name="works">
        <ErrorState title="Could not load works" error={index.error} onRetry={index.retry} />
      </Surface>
    );
  }

  // The work the open part belongs to: the story you are in is the one New
  // work offers to adapt.
  const byId = new Map(tree.map((w) => [w.id, w]));
  let top = workId ? byId.get(workId) : undefined;
  for (let i = 0; top?.parentId && i < 8; i += 1) top = byId.get(top.parentId) ?? undefined;
  const topOfOpen = top ? { id: top.id, title: top.title, type: top.type } : null;

  // The work you have open is shown inside its story, so opening a chapter
  // does not leave it hidden under a shut work.
  const revealing = new Set<string>();
  for (let up = (workId ? byId.get(workId)?.parentId : null) ?? null, i = 0; up && i < 8; i += 1) {
    revealing.add(up);
    up = byId.get(up)?.parentId ?? null;
  }
  const shown: typeof tree = [];
  let hidingBelow: number | null = null;
  for (const w of tree) {
    if (hidingBelow !== null && w.depth > hidingBelow) continue;
    hidingBelow = null;
    shown.push(w);
    if ((w.partCount ?? 0) > 0 && !(opened[w.id] ?? revealing.has(w.id))) hidingBelow = w.depth;
  }

  const standalone = tree.filter((w) => w.depth === 0).length;
  const parts = tree.length - standalone;

  return (
    <Surface name="works">
      <div className="editorial-family-workspace" data-mobile-view={openId ? 'record' : 'cast'}>
        <SurfaceMasthead
          title={universe.data?.title ?? 'Works'}
          action={(
            <NewWork
              works={tree.filter((w) => w.depth === 0).map(({ id, title, type }) => ({ id, title, type }))}
              selected={topOfOpen}
              onCreate={async (spec) => {
                const made = await editorialApi.createWork(universeId, spec);
                // An adaptation knows what it adapts, so what it is and a style
                // for its pictures can be proposed at once. A work of your own
                // needs a description first, and is shaped from it as before.
                const asks = spec.adaptedFromId || spec.brief ? ['description', 'imageStyle', 'imageStyleNegative'] : [];
                for (const field of asks) {
                  await editorialApi.askForWorkCanon(universeId, made.id, [field], spec.brief || undefined);
                }
                if (!spec.adaptedFromId && spec.brief) await editorialApi.askForWorkParts(universeId, made.id, spec.brief);
                return made;
              }}
              onCreated={(id, note) => {
                index.retry();
                requests.retry();
                set({ open: id });
                setSaid(note);
              }}
              onFailed={setSaid}
            />
          )}
          standfirst={tree.length
            ? `${plural(standalone, 'work')}, made of ${plural(parts, 'part')}.`
            : 'Nothing composed yet.'}
          status={said}
        />

        <div className="editorial-panes">
          <div className="editorial-cast-column">
            <div className="editorial-section-header">
              <h2 className="editorial-section-title">The library</h2>
              <span className="editorial-register__count">{plural(tree.length, 'entry', 'entries')}</span>
            </div>

            <nav className="editorial-pane editorial-pane--cast" aria-label="The library">
              {tree.length === 0 ? (
                <p className="editorial-rail__note">
                  Nothing composed yet. A work is made of parts, and each part of prose.
                </p>
              ) : (
                <ul className="editorial-tree">
                  {shown.map((w) => {
                    const isOpen = opened[w.id] ?? revealing.has(w.id);
                    const name = w.title || 'Untitled';
                    return (
                      <li key={w.id} className="editorial-tree__node">
                        <div className="editorial-tree__row" style={{ paddingLeft: `${w.depth * 1.25}rem` }}>
                          {(w.partCount ?? 0) > 0 ? (
                            <button
                              type="button"
                              className="editorial-button editorial-button--ghost editorial-tree__disclose"
                              aria-expanded={isOpen}
                              aria-label={`${isOpen ? 'Hide' : 'Show'} the parts of ${name}`}
                              onClick={() => setOpened((was) => ({ ...was, [w.id]: !isOpen }))}
                            >
                              <span className="editorial-house__mark" aria-hidden="true" data-open={isOpen || undefined} />
                            </button>
                          ) : (
                            <span className="editorial-tree__gutter" aria-hidden="true" />
                          )}
                          <button
                            type="button"
                            className="editorial-button editorial-placelist__row editorial-tree__name"
                            aria-pressed={w.id === workId}
                            onClick={() => set({ open: w.id })}
                          >
                            <span className="editorial-placelist__name">{name}</span>
                            <span className="editorial-placelist__meta">
                              {w.depth === 0
                                ? [formatLabel(w.type), w.partCount ? plural(w.partCount, 'part') : null]
                                  .filter(Boolean).join(' · ')
                                : [w.partNumber ? `Part ${w.partNumber}` : null,
                                  w.words ? plural(w.words, 'word') : 'not written yet']
                                  .filter(Boolean).join(' · ')}
                            </span>
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </nav>
          </div>

          <div className="editorial-pane editorial-pane--record" ref={recordPane}>
            <BackToList label="The library" onBack={() => set({ open: '' })} />
            {open.data ? (
              <Detail
                key={open.data.work.id}
                universeId={universeId}
                activeWorkId={universe.data?.activeWorkId ?? null}
                onUseStyle={async (id) => {
                  await editorialApi.setActiveWork(universeId, id);
                  universe.retry();
                }}
                depth={open.data}
                drafting={drafting}
                filing={filing}
                requests={live}
                history={requests.data ?? []}
                onOpen={(id) => set({ open: id })}
                onAskCanon={askForCanon}
                onDeleted={(next: string) => { set({ open: next }); reload(); }}
                onChanged={reload}
                onSaid={setSaid}
              />
            ) : open.status === 'error' ? (
              <ErrorState title="Could not read this work" error={open.error} onRetry={open.retry} />
            ) : (
              <EmptyState
                title={tree.length ? 'Nothing chosen' : 'No works yet'}
                description={tree.length ? 'Pick a work or a part to read and add to it.' : 'Start one with New work, above.'}
              />
            )}
          </div>
        </div>
      </div>
    </Surface>
  );
}

/** One work or part, in full. */
function Detail({
  onDeleted,
  universeId, depth, drafting, filing, requests, history, onOpen, onAskCanon, onChanged, onSaid,
  activeWorkId, onUseStyle,
}: {
  universeId: string;
  /** The work whose style the universe's pictures are drawn in. */
  activeWorkId: string | null;
  onUseStyle: (workId: string) => Promise<void>;
  depth: WorkInDepth;
  drafting: Set<string>;
  filing: boolean;
  requests: CanonRequest[];
  /** Everything asked of the works, including what was refused or failed. */
  history: CanonRequest[];
  onOpen: (id: string) => void;
  onAskCanon: (fields: string[], brief?: string) => Promise<void>;
  onDeleted: (next: string) => void;
  onChanged: () => void;
  onSaid: (s: string) => void;
}) {
  const { work, parts, parent, cast } = depth;
  const arcs = useAsync((sig) => editorialApi.listArcs(universeId, sig), [universeId]);
  const actNumber = (actId?: string | null) => depth.acts?.find((a) => a.id === actId)?.actNumber;
  const relink = async (patch: Record<string, string | null>, said: string) => {
    try {
      await editorialApi.updateWorkRecord(work.id, patch);
      onSaid(said);
      onChanged();
    } catch (e) {
      onSaid(`Not changed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const drafts = depth.drafts ?? [];
  const [reordering, setReordering] = useState(false);
  /**
   * The cover: a page of the work's own, designed in the studio like any
   * page, with a frame for its picture and the title set on it. A story
   * shows it here and opens with it in print and in the book.
   */
  const navigate = useNavigate();
  const own = useAsync((s) => editorialApi.listWorkPages(work.id, s), [work.id]);
  const cover = (own.data?.pages ?? []).find((p) => isCover(p.design)) ?? null;
  const coverArt = useAsync((s) => (cover ? editorialApi.listMedia(universeId, s) : Promise.resolve([])), [universeId, cover?.id]);
  const coverDrawn = (panelId: string) => (coverArt.data ?? []).filter((a) => a.subject?.type === 'panel' && String(a.subject.id) === panelId);
  const [makingCover, setMakingCover] = useState(false);
  const makeCover = async () => {
    setMakingCover(true);
    try {
      const added = await editorialApi.addWorkPage(work.id, '');
      const frame = await editorialApi.addWorkPanel(added.id);
      await editorialApi.updateWorkPage(added.id, { design: { ...COVER_DESIGN, frames: { [frame.id]: { x: 0, y: 0, width: 100, height: 100, imageX: 50, imageY: 50 } }, texts: coverTexts(work.title) } });
      navigate(`${boardPath(universeId, work.id)}?plate=${encodeURIComponent(added.id)}`);
    } catch (e) {
      onSaid(`No cover made: ${e instanceof Error ? e.message : String(e)}`);
      setMakingCover(false);
    }
  };
  /** One part moved from one place in the order to another; the rest keep their order. */
  const reorder = async (from: number, to: number) => {
    if (reordering || to < 0 || to >= parts.length) return;
    const ids = parts.map((p) => p.id);
    const [moved] = ids.splice(from, 1);
    ids.splice(to, 0, moved);
    setReordering(true);
    try {
      await editorialApi.reorderWorkParts(work.id, ids);
      onSaid(`${parts[from].title || 'Untitled'} is now part ${to + 1}.`);
      onChanged();
    } catch (e) {
      onSaid(`Not moved: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setReordering(false);
    }
  };
  const styleInUse = activeWorkId === work.id;
  // A graphic novel's part is a script, not prose, and says so.
  const proseName = contentName(work.type);
  const [confirmingPictures, setConfirmingPictures] = useState(false);
  const [askingPictures, setAskingPictures] = useState(false);
  const isPart = Boolean(parent);
  const hasProse = Boolean(work.content?.trim());

  // A work that stands alone can carry prose of its own. What a story was
  // planned with before it had parts is an earlier draft, listed with the
  // others below, not a second "prose" field on the story.
  const fields = useMemo<RecordSpec[]>(() => {
    const base = isPart || hasProse
      ? [...(isPart ? PART_FIELDS : [...WORK_FIELDS, PART_FIELDS[1]])]
      : WORK_FIELDS;
    const shaped = base.map((f) => (f.key !== 'content' ? f : {
      ...f,
      label: proseName,
      ...(work.words > WRITTEN ? { hint: WRITTEN_HINT } : {}),
    }));
    if (isPart) return shaped;
    const adapted = Boolean(work.adaptedFromId) || Boolean(work.metadata?.adaptation);
    const hasStyle = Boolean(work.imageStyle?.trim());
    const styleHint = !hasStyle
      ? 'The style its pictures are drawn in: medium, line, color, light and mood. Write it, or Collaborate for one suited to its form and audience.'
      : styleInUse
        ? 'In use: every picture asked for in this universe is drawn in this style. Draw the cast and places again to have them in it.'
        : "Not in use: pictures are drawn in another work's style until you choose Use for pictures.";
    return [...shaped, ...(adapted ? [ADAPTATION_FIELD] : []),
      ...PICTURE_FIELDS.map((f) => (f.key === 'imageStyle' ? { ...f, hint: styleHint } : f))];
  }, [isPart, hasProse, work.words, work.imageStyle, work.adaptedFromId, work.metadata, styleInUse, proseName]);
  // Its cast and the places it draws on, drawn again in its style: one
  // request each, arriving as proposals on Characters and Geography.
  const placeIds = (work.sourceCanonReferences ?? [])
    .filter((r) => r.entityType === 'location' && r.entityId).map((r) => r.entityId);
  const subjects = cast.length + placeIds.length;
  const drawAgain = async () => {
    setAskingPictures(true);
    let asked = 0;
    try {
      for (const c of cast) { await editorialApi.askForImages(universeId, c.id); asked += 1; }
      for (const id of placeIds) { await editorialApi.askForPlacePicture(universeId, id); asked += 1; }
      onSaid(`Asked for new pictures of ${plural(cast.length, 'person', 'people')} and ${plural(placeIds.length, 'place')} in this style. `
        + 'They arrive as proposals on Characters and Geography, to keep or refuse.');
    } catch (e) {
      onSaid(`Asked for ${asked} of ${subjects}; the next failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setAskingPictures(false);
      setConfirmingPictures(false);
    }
  };
  const pictureActions = !work.imageStyle?.trim() ? null : !styleInUse ? (
    <button type="button" className="editorial-link" onClick={() => void onUseStyle(work.id)}>Use for pictures</button>
  ) : askingPictures ? (
    <span className="editorial-field__drafting">Asking…</span>
  ) : confirmingPictures ? (
    <>
      <button type="button" className="editorial-link" onClick={() => void drawAgain()}>
        {`Ask for ${plural(subjects, 'picture set')}`}
      </button>
      <button type="button" className="editorial-link" onClick={() => setConfirmingPictures(false)}>Not now</button>
    </>
  ) : subjects ? (
    <button type="button" className="editorial-link" onClick={() => setConfirmingPictures(true)}>
      Draw the cast and places again
    </button>
  ) : null;

  const groups: RecordGroup[] = isPart
    ? PART_PARTS.map((g) => (g.keys.includes('content') ? { ...g, title: proseName } : g))
    : [
      // The adaptation's brief belongs with what the work is, because it is
      // the other half of the same answer: what this is, and what it was made from.
      ...(hasProse ? [WORK_PARTS[0], { title: proseName, keys: ['content'], startClosed: true }] : WORK_PARTS)
        .map((g) => (fields.some((f) => f.key === 'adaptation') && g.keys.includes('description')
          ? { ...g, keys: [...g.keys, 'adaptation'] } : g)),
      { title: 'Its pictures', keys: PICTURE_FIELDS.map((f) => f.key), actions: pictureActions },
    ];
  const partWords = parts.reduce((n, p) => n + (p.words || 0), 0);

  const mine = (r: CanonRequest) => (r.payload as { workId?: string }).workId === work.id;
  const proposals = requests.filter(
    (r) => mine(r) && r.payload?.proposed && r.artifactType === 'work_canon_request',
  );
  const partsProposed = requests.filter(
    (r) => mine(r) && r.payload?.proposed && r.artifactType === 'work_parts_request',
  );
  const workOf = (r: CanonRequest) => (r.payload as { workId?: string }).workId ?? '';
  const partIds = new Set(parts.map((p) => p.id));
  const partProposals = requests.filter(
    (r) => partIds.has(workOf(r)) && r.payload?.proposed && r.artifactType === 'work_canon_request',
  );
  const partsWriting = parts.filter((p) => requests.some(
    (r) => workOf(r) === p.id && !r.payload?.proposed && r.artifactType === 'work_canon_request',
  ));
  const partsPending = requests.some(
    (r) => mine(r) && !r.payload?.proposed && r.artifactType === 'work_parts_request',
  );
  // Read and Print need prose in force. Prose an agent writes arrives as a
  // proposal, so a new work -- or one whose chapters are still proposals --
  // has none yet; the page says so rather than leaving the links missing.
  const readableNow = isReadable(work.type) && (parts.length ? partWords > 0 : work.words > 0);
  const asksForProse = (r: CanonRequest) => ((r.payload as { fields?: string[] }).fields ?? []).includes('content');
  const proseWaiting = [...proposals, ...partProposals].some(asksForProse);
  const proseWriting = requests.some((r) => (mine(r) || partIds.has(workOf(r)))
    && !r.payload?.proposed && r.artifactType === 'work_canon_request' && asksForProse(r));

  // The newest thing asked of this work, when it came to nothing. Asking again,
  // or accepting anything since, is newer and so hides it.
  const lastAsked = history.filter(mine)
    .sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))[0];
  const failure = lastAsked?.status === 'rejected' && lastAsked.payload?.failed
    ? {
      what: lastAsked.artifactType === 'work_parts_request'
        ? 'Proposing its parts'
        : (lastAsked.payload.fields ?? []).includes('content')
          ? (lastAsked.payload.revise ? 'Revising the prose' : 'Composing the prose')
          : `Writing ${(lastAsked.payload.fields ?? []).map((k) => fields.find((f) => f.key === k)?.label ?? k).join(', ')}`,
      reason: lastAsked.payload.failed.reason,
    }
    : null;

  const save = async (field: string, value: string | string[]) => {
    await editorialApi.updateWorkRecord(work.id, { [field]: value });
    onChanged();
  };

  const askForParts = async (brief?: string) => {
    try {
      await editorialApi.askForWorkParts(universeId, work.id, brief || undefined);
      onSaid('Asked what this is made of. The proposal arrives below.');
      onChanged();
    } catch (e) {
      onSaid(`Not asked: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // What it draws on, grouped by kind, each linked to where it lives.
  const drawsOn = useMemo(() => {
    const byKind = new Map<string, Array<{ name: string; to: string | null }>>();
    const add = (kind: string, name: string, id: string) => {
      const place = CANON_SURFACE[kind];
      const to = place
        ? `${universeSectionPath(universeId, place.section)}?${place.param}=${encodeURIComponent(id)}${kind === 'character' ? '&cast=all' : ''}`
        : null;
      if (!byKind.has(kind)) byKind.set(kind, []);
      if (!byKind.get(kind)!.some((e) => e.name === name)) byKind.get(kind)!.push({ name, to });
    };
    for (const c of cast) add('character', c.name, c.id);
    for (const r of work.sourceCanonReferences ?? []) {
      if (r?.name && r?.entityId) add(r.entityType, r.name, r.entityId);
    }
    return [...byKind.entries()];
  }, [cast, work.sourceCanonReferences, universeId]);

  return (
    <>
      <div className="editorial-section-header editorial-place-head">
        <RecordTitle
          actions={(
<DeleteCanon
              quiet
              kind="work"
              id={work.id}
              what={isPart ? 'part' : 'work'}
              name={work.title}
              onDeleted={() => onDeleted(parent?.id ?? '')}
              onSaid={onSaid}
            />
          )}
          name={work.title}
          what={isPart ? 'part' : 'work'}
          onRename={async (title) => {
            await editorialApi.updateWorkRecord(work.id, { title });
            onChanged();
          }}
          onSaid={onSaid}
        />
        <div className="editorial-section-header__actions">
          <Collaborate
            variant="button"
            onFiled={onChanged}
            about={{ kind: 'work', id: work.id }}
            label={filing ? 'Asking…' : drafting.size > 0 ? 'Drafting…' : 'Collaborate'}
            disabled={filing || drafting.size > 0}
            onAsk={(brief) => onAskCanon(fields
              .filter((f) => !f.noAgent && !PICTURE_KEYS.has(f.key) && !(f.key === 'content' && work.words > WRITTEN))
              .map((f) => f.key).filter((k) => !drafting.has(k)), brief)}
          />
          {/* The three views of a work, named as they are named in every
              view's own bar: Read, Studio, Print. */}
          {readableNow && (
            <Link className="editorial-link" to={readerPath(universeId, parts.length ? parts[0].id : work.id)}>Read</Link>
          )}
          {hasPages(work.type) && (
            <Link className="editorial-link" to={boardPath(universeId, isPart || !parts.length ? work.id : parts[0].id)}>Studio</Link>
          )}
          {readableNow && (
            <Link className="editorial-link" to={printPath(universeId, parts.length ? parts[0].id : work.id, parts.length ? 'scope=story' : '')}>Print</Link>
          )}
        </div>
      </div>

      {isReadable(work.type) && !readableNow && (
        <p className="editorial-rail__note">
          {proseWaiting
            ? 'Read and Print open once its prose is in force. The prose written for it is below, waiting for you to put it in force.'
            : proseWriting
              ? 'Read and Print open once its prose is written and put in force. It is being written now.'
              : `Read and Print open once ${parts.length ? 'a part' : 'it'} has prose.`}
        </p>
      )}

      {/* A whole story is published, never one of its parts on its own. */}
      {!isPart && readableNow && (
        <PublishControl workId={work.id} title={work.title} onSaid={onSaid} />
      )}

      <p className="editorial-rail__note">
        {/* The form can be changed: a storybook that grows into an illustrated
            novel keeps its pages, frames and pictures; only how it is read,
            composed and printed changes, and its parts change with it. */}
        {isPart ? formName(work.type) : (
          <select
            className="editorial-field__input editorial-workform"
            aria-label="Form"
            value={work.type}
            onChange={async (e) => {
              const type = e.target.value;
              try {
                await editorialApi.updateWorkRecord(work.id, { type });
                onSaid(`Now ${formName(type).match(/^[aeiou]/i) ? 'an' : 'a'} ${formName(type).toLowerCase()}. Its pages and pictures are kept; the reader, studio and print treat it as one.`);
                onChanged();
              } catch (err) { onSaid(`Not changed: ${err instanceof Error ? err.message : String(err)}`); }
            }}
          >
            {WORK_FORMATS.map((f) => <option key={f.key} value={f.key}>{f.one}</option>)}
          </select>
        )}
        {' · '}
        {[audienceLabel(work.audience), work.status ? inWords(work.status) : null,
          parts.length
            ? `${plural(partWords, 'word')} across ${plural(parts.length, 'part')}`
            : work.words ? plural(work.words, 'word') : null].filter(Boolean).join(' · ')}
        {parent && (
          <>
            {' · '}
            {work.partNumber ? `part ${work.partNumber} of ` : 'part of '}
            <button type="button" className="editorial-link" onClick={() => onOpen(parent.id)}>
              {parent.title}
            </button>
          </>
        )}
      </p>

      {/* The cover, for a work that is not itself a part. */}
      {!isPart && (
        <section className="editorial-cover">
          {cover ? (
            <Link className="editorial-cover__page" to={`${boardPath(universeId, work.id)}?plate=${encodeURIComponent(cover.id)}`} aria-label="Design the cover">
              <PageCanvas page={cover} design={designFor(cover.design)} pictures={coverDrawn} miniature preview />
            </Link>
          ) : (
            <div className="editorial-cover__none" aria-hidden="true" />
          )}
          <div className="editorial-cover__about">
            <h3 className="editorial-section-title">Cover</h3>
            <p className="editorial-rail__note">
              {cover
                ? 'Opens the work in print and in the book. Its picture and title are designed in the studio.'
                : 'No cover yet. A cover is an upright page with a frame for its picture and the title set on it, designed in the studio.'}
            </p>
            {cover
              ? <Link className="editorial-link" to={`${boardPath(universeId, work.id)}?plate=${encodeURIComponent(cover.id)}`}>Design the cover</Link>
              : <button type="button" className="editorial-button editorial-button--secondary" disabled={makingCover} onClick={() => void makeCover()}>{makingCover ? 'Making…' : 'Make a cover'}</button>}
          </div>
        </section>
      )}

      {/* What it adapts, and what has been made from it. */}
      {(depth.adaptedFrom || (depth.adaptations?.length ?? 0) > 0) && (
        <p className="editorial-rail__note">
          {depth.adaptedFrom && (
            <>
              {'Adapted from '}
              <button type="button" className="editorial-link" onClick={() => onOpen(depth.adaptedFrom!.id)}>
                {depth.adaptedFrom.title}
              </button>
              {depth.adaptations?.length ? ' · ' : ''}
            </>
          )}
          {depth.adaptations?.length ? (
            <>
              {'Adapted as '}
              {depth.adaptations.map((a, i) => (
                <span key={a.id}>
                  {i ? ', ' : ''}
                  <button type="button" className="editorial-link" onClick={() => onOpen(a.id)}>{a.title}</button>
                  {` (${formName(a.type).toLowerCase()})`}
                </span>
              ))}
            </>
          ) : null}
        </p>
      )}

      {/* What it tells. A work is built from an arc; a part of one tells one of
          that arc's acts. Collaborate reads the arc -- and the act -- in full. */}
      {!isPart ? (
        <label className="editorial-eventparent">
          <span className="editorial-eventparent__label">Built from</span>
          <select
            className="editorial-field__select"
            value={work.arcId ?? ''}
            onChange={(e) => {
              const chosen = (arcs.data ?? []).find((x) => x.id === e.target.value);
              void relink({ arcId: e.target.value || null }, chosen
                ? `Built from ${chosen.title}. Its parts are proposed from its acts.`
                : 'No longer built from an arc.');
            }}
          >
            <option value="">No arc</option>
            {(arcs.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.title || 'Untitled'}</option>)}
          </select>
          {depth.arc && (
            <Link
              className="editorial-link"
              to={`${universeSectionPath(universeId, 'arcs')}?open=${encodeURIComponent(depth.arc.id)}`}
            >
              Open the arc
            </Link>
          )}
        </label>
      ) : depth.arc ? (
        <label className="editorial-eventparent">
          <span className="editorial-eventparent__label">{`Tells, from ${depth.arc.title}`}</span>
          <select
            className="editorial-field__select"
            value={depth.act?.id ?? ''}
            onChange={(e) => {
              const chosen = depth.acts.find((x) => x.id === e.target.value);
              void relink({ actId: e.target.value || null }, chosen
                ? `Tells act ${chosen.actNumber}. Composing it follows that act's beats.`
                : 'No longer tells a particular act.');
            }}
          >
            <option value="">No particular act</option>
            {depth.acts.map((x) => <option key={x.id} value={x.id}>{`Act ${x.actNumber}: ${x.title || 'Untitled'}`}</option>)}
          </select>
        </label>
      ) : null}

      <RecordSections
        about={{ kind: 'work', id: work.id }}
        key={work.id}
        name="work"
        specs={fields}
        groups={groups}
        valueOf={(k) => String(k === 'adaptation'
          ? work.metadata?.adaptation ?? ''
          : (work as unknown as Record<string, unknown>)[k] ?? '')}
        drafting={drafting}
        onCollaborate={onAskCanon}
        onSave={save}
      />

      {failure && (
        <p className="editorial-field__failed" role="status">
          {`${failure.what} came to nothing: ${failure.reason.replace(/\.?$/, '.')} `}
          Collaborate to ask again.
        </p>
      )}

      {proposals.map((row) => (
        <Proposal
          key={row.id}
          request={row}
          labelFor={(key) => fields.find((f) => f.key === key)?.label ?? key}
          readCurrent={() => currentFieldsOf(work.id)}
          onAccept={async (proposed) => {
            await editorialApi.updateWorkRecord(work.id, 'content' in proposed
              ? { ...proposed, draftReason: 'Before a composed version was put in force' }
              : proposed);
          }}
          onChanged={onChanged}
          onSaid={onSaid}
        />
      ))}

      {/* What a review of the whole work asked of its chapters, reviewed here
          rather than a chapter at a time. */}
      {(partProposals.length > 0 || partsWriting.length > 0) && (
        <section className="editorial-band">
          <div className="editorial-section-header">
            <h3 className="editorial-section-title">Proposed changes to its parts</h3>
          </div>
          {partsWriting.length > 0 && (
            <p className="editorial-rail__note">{`Being written: ${partsWriting.map((p) => p.title).join(', ')}.`}</p>
          )}
          {partProposals.map((row) => {
            const part = parts.find((p) => p.id === workOf(row));
            if (!part) return null;
            return (
              <div key={row.id} className="editorial-partproposal">
                <p className="editorial-partproposal__title">
                  <button type="button" className="editorial-link" onClick={() => onOpen(part.id)}>{part.title}</button>
                </p>
                <Proposal
                  request={row}
                  labelFor={(key) => (key === 'content' ? proseName : 'What happens')}
                  readCurrent={() => currentFieldsOf(part.id)}
                  onAccept={async (proposed) => {
                    await editorialApi.updateWorkRecord(part.id, 'content' in proposed
                      ? { ...proposed, draftReason: 'Before a revision was put in force' }
                      : proposed);
                  }}
                  onChanged={onChanged}
                  onSaid={onSaid}
                />
              </div>
            );
          })}
        </section>
      )}

      {drafts.length > 0 && (
        <Drafts
          workId={work.id}
          drafts={drafts}
          // A story made of parts is read as its parts; restoring prose onto it
          // would put back a page the reader never shows.
          canRestore={parts.length === 0}
          onChanged={onChanged}
          onSaid={onSaid}
        />
      )}

      <section className="editorial-band">
        <div className="editorial-section-header">
          <h3 className="editorial-section-title">{isPart ? 'What it is made of' : 'Its parts'}</h3>
          <div className="editorial-section-header__actions">
            <NewRecord
              label="New part"
              prompt="What is this part called?"
              placeholder="Chapter 6: The Long Burn"
              briefPrompt="What happens in it?"
              briefPlaceholder="The convoy's last jump, and what Malakor leaves behind at Nexus Prime"
              onCreate={async (title) => (await editorialApi.createWorkPart(work.id, title)).id}
              onWrite={async (id, brief) => {
                await editorialApi.askForWorkCanon(universeId, id, ['description'], brief);
              }}
              onCreated={(id) => { onChanged(); onOpen(id); }}
              onFailed={onSaid}
            />
            {/* A different ask from the record's Collaborate: this proposes
                PARTS, and each becomes a real one once it is accepted. */}
            {partsPending ? (
              <span className="editorial-field__drafting">Drafting…</span>
            ) : (
              <Collaborate onAsk={askForParts} about={{ kind: 'work', id: work.id, fields: ['parts'] }} />
            )}
          </div>
        </div>

        {parts.length === 0 && partsProposed.length === 0 && (
          <p className="editorial-rail__note">
            {isPart
              ? 'Nothing inside it yet. A long chapter can be broken into scenes here.'
              : 'No parts yet. Add one, or Collaborate to have what it is made of proposed.'}
          </p>
        )}

        {parts.length > 0 && (
          <ul className="editorial-placelist">
            {parts.map((p, i) => (
              <li key={p.id} className="editorial-placelist__item">
                {/* Parts are numbered as they are added, so a prologue written
                    last was the last part. Up and down renumber them all. */}
                {parts.length > 1 && (
                  <span className="editorial-placelist__order">
                    <button
                      type="button"
                      className="editorial-button editorial-button--icon"
                      aria-label={`Move ${p.title || 'Untitled'} up`}
                      title="Move up"
                      disabled={i === 0 || reordering}
                      onClick={() => void reorder(i, i - 1)}
                    >
                      <FontAwesomeIcon icon={faChevronUp} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="editorial-button editorial-button--icon"
                      aria-label={`Move ${p.title || 'Untitled'} down`}
                      title="Move down"
                      disabled={i === parts.length - 1 || reordering}
                      onClick={() => void reorder(i, i + 1)}
                    >
                      <FontAwesomeIcon icon={faChevronDown} aria-hidden="true" />
                    </button>
                  </span>
                )}
                <button
                  type="button"
                  className="editorial-button editorial-placelist__row"
                  onClick={() => onOpen(p.id)}
                >
                  <span className="editorial-placelist__name">{p.title || 'Untitled'}</span>
                  <span className="editorial-placelist__meta">
                    {[p.partNumber ? `Part ${p.partNumber}` : null,
                      actNumber(p.actId) ? `act ${actNumber(p.actId)}` : null,
                      p.words ? plural(p.words, 'word') : 'not written yet'].filter(Boolean).join(' · ')}
                  </span>
                </button>
                {/* On the row, where the parts are. The only other Delete was
                    beside the part's own title, invisible until that title was
                    hovered, so a work could be taken apart only by somebody who
                    already knew the control was there. */}
                <DeleteCanon
                  muted
                  kind="work"
                  id={p.id}
                  what="part"
                  name={p.title || 'Untitled'}
                  onDeleted={onChanged}
                  onSaid={onSaid}
                />
              </li>
            ))}
          </ul>
        )}

        {/* Below the parts that exist, numbered from the next one, because
            that is where they would go. Through the shared proposal block, so
            a set that is nearly right can be sent back with a reason rather
            than only added or refused. */}
        {partsProposed.map((row) => {
          const listed = ((row.payload as {
            proposed?: { parts?: Array<{ title: string; description: string; act?: number }> };
          }).proposed?.parts) ?? [];
          return (
            <Proposal
              key={row.id}
              request={row}
              labelFor={() => 'Parts'}
              acceptLabel={`Add ${plural(listed.length, 'part')}`}
              acceptedMessage={`${plural(listed.length, 'part')} added, in order.`}
              render={() => (
                <ol
                  className="editorial-placeproposal__list editorial-placeproposal__list--ordered"
                  start={parts.length + 1}
                >
                  {listed.map((p) => (
                    <li key={p.title}>
                      <span className="editorial-workparts__title">
                        {p.title}
                        {p.act ? ` · act ${p.act}` : ''}
                      </span>
                      {p.description && <span className="editorial-workparts__summary">{p.description}</span>}
                    </li>
                  ))}
                </ol>
              )}
              onAccept={async () => {
                // In order, so the parts are numbered the way they were proposed.
                for (const p of listed) {
                  const act = p.act ? depth.acts.find((x) => x.actNumber === p.act)?.id ?? null : null;
                  await editorialApi.createWorkPart(work.id, p.title, p.description, act);
                }
              }}
              onChanged={onChanged}
              onSaid={onSaid}
            />
          );
        })}
      </section>

      {drawsOn.length > 0 && (
        <section className="editorial-band">
          <div className="editorial-section-header">
            <h3 className="editorial-section-title">What it draws on</h3>
          </div>
          <ul className="editorial-entrygroup">
            {drawsOn.map(([kind, entries]) => (
              <li className="editorial-entrygroup__group" key={kind}>
                <span className="editorial-entrygroup__kind">{inWords(kind)}</span>
                <span className="editorial-entrygroup__who">
                  {entries.map((e, i) => (
                    <span key={e.name}>
                      {i > 0 && ', '}
                      {e.to ? <Link className="editorial-link" to={e.to}>{e.name}</Link> : e.name}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

const when = (iso: string) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
  });
};

/**
 * What the prose was before something replaced it, newest first. Each can be
 * read in full, put back, or deleted; putting one back keeps what it replaces.
 * Several can be ticked and deleted together, or all of them at once: a
 * chapter edited a word at a time keeps a draft for every spell of editing,
 * and clearing forty of them one dialog at a time is no way to tidy.
 */
function Drafts({
  workId, drafts, canRestore, onChanged, onSaid,
}: {
  workId: string;
  drafts: WorkDraft[];
  canRestore: boolean;
  onChanged: () => void;
  onSaid: (s: string) => void;
}) {
  const [reading, setReading] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const chosen = drafts.filter((d) => ticked.has(d.id));
  const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const tick = (id: string, on: boolean) => setTicked((was) => {
    const next = new Set(was);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  const toggle = async (id: string) => {
    if (reading[id] !== undefined) {
      setReading((open) => {
        const next = { ...open };
        delete next[id];
        return next;
      });
      return;
    }
    try {
      const draft = await editorialApi.getWorkDraft(id);
      setReading((open) => ({ ...open, [id]: draft.content }));
    } catch (e) {
      onSaid(`Could not open that draft: ${why(e)}`);
    }
  };

  const restore = async (draft: WorkDraft) => {
    setBusy(draft.id);
    try {
      await editorialApi.restoreWorkDraft(draft.id);
      onSaid(`Restored the draft from ${when(draft.createdAt)}. What it replaced is kept as a draft.`);
      onChanged();
    } catch (e) {
      onSaid(`Not restored: ${why(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="editorial-band">
      <div className="editorial-section-header">
        <h3 className="editorial-section-title">Earlier drafts</h3>
        <span className="editorial-register__count">{plural(drafts.length, 'draft')}</span>
        <div className="editorial-drafts__sweep">
          {chosen.length > 0 && (
            <DeleteRecord
              what="draft"
              name={chosen.length === 1 ? 'the draft ticked' : `the ${chosen.length} drafts ticked`}
              label={`Delete ${chosen.length === 1 ? 'the one ticked' : `the ${chosen.length} ticked`}`}
              confirm={chosen.length === 1 ? 'Delete it' : 'Delete them'}
              keep={chosen.length === 1 ? 'Keep it' : 'Keep them'}
              onDelete={async () => {
                const { deleted } = await editorialApi.deleteWorkDrafts(workId, chosen.map((d) => d.id));
                setTicked(new Set());
                return `Deleted ${plural(deleted, 'draft')}.`;
              }}
              onDeleted={onChanged}
              onSaid={onSaid}
            />
          )}
          {drafts.length > 1 && (
            <DeleteRecord
              what="draft"
              name={`all ${drafts.length} earlier drafts`}
              label="Delete all earlier drafts"
              confirm="Delete them all"
              keep="Keep them"
              muted
              onDelete={async () => {
                const { deleted } = await editorialApi.deleteWorkDrafts(workId);
                setTicked(new Set());
                return `Deleted ${plural(deleted, 'draft')}. The prose as it stands is untouched.`;
              }}
              onDeleted={onChanged}
              onSaid={onSaid}
            />
          )}
        </div>
      </div>
      <ul className="editorial-drafts">
        {drafts.map((draft) => {
          const text = reading[draft.id];
          return (
            <li key={draft.id} className="editorial-drafts__item">
              <div className="editorial-drafts__head">
                <label className="editorial-drafts__tick">
                  <input
                    type="checkbox"
                    checked={ticked.has(draft.id)}
                    onChange={(e) => tick(draft.id, e.target.checked)}
                    aria-label={`Tick the draft from ${when(draft.createdAt)} to delete it with others`}
                  />
                </label>
                <span className="editorial-drafts__when">{when(draft.createdAt)}</span>
                <span className="editorial-drafts__meta">{`${plural(draft.words, 'word')} · ${draft.reason}`}</span>
              </div>
              {text !== undefined
                ? <p className="editorial-drafts__text">{text}</p>
                : <p className="editorial-drafts__opening">{draft.opening}</p>}
              <div className="editorial-field__actions">
                <button
                  type="button"
                  className="editorial-link"
                  aria-expanded={text !== undefined}
                  onClick={() => void toggle(draft.id)}
                >
                  {text !== undefined ? 'Close it' : 'Read it'}
                </button>
                {canRestore && (
                  <button
                    type="button"
                    className="editorial-link"
                    disabled={busy === draft.id}
                    onClick={() => void restore(draft)}
                  >
                    {busy === draft.id ? 'Restoring…' : 'Restore'}
                  </button>
                )}
                <DeleteRecord
                  what="draft"
                  name={`the draft from ${when(draft.createdAt)}`}
                  onDelete={() => editorialApi.deleteWorkDraft(draft.id)}
                  onDeleted={onChanged}
                  onSaid={onSaid}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
