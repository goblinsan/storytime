import { useEffect, useRef, useState } from 'react';
import { AUDIENCES, WORK_FORMATS, formName } from '../workFormats';

export interface WorkSource {
  id: string;
  title: string;
  type: string;
}

/** A work asked for from outside the dialog: one from scratch, or a telling of a work that exists. */
export type WorkAsk = { way: 'scratch' } | { way: 'adapt'; from: WorkSource };

export interface NewWorkSpec {
  title: string;
  type: string;
  audience: string;
  /** The work it adapts, or null for one started from scratch. */
  adaptedFromId: string | null;
  /** What the author asked of the adaptation, held to for every part it writes. */
  adaptation: string;
  brief: string;
}

/**
 * Starting a work: a new telling of one that exists, or one of your own.
 *
 * The two are different asks. Adapting keeps a story and changes its form --
 * a graphic novel of The Harrowed Veil, for a PG-13 reader -- so it begins
 * from the story's own parts, one for each, each written from the part it
 * adapts. Starting from scratch begins from the universe's canon and nothing
 * else. Both choose a form and an audience, because the agent writes to both.
 *
 * The same dialog as every other surface's New control, in the same classes:
 * a first screen of two ways in, each with its reason, then the form.
 */
export default function NewWork({
  works, selected, onCreate, onCreated, onFailed, shown, onDone, words,
}: {
  /** The works that stand alone, any of which can be adapted. */
  works: WorkSource[];
  /** The work open now, offered as the one to adapt. */
  selected: WorkSource | null;
  onCreate: (spec: NewWorkSpec) => Promise<{ id: string; partsMade?: number }>;
  onCreated: (id: string, said: string) => void;
  onFailed: (why: string) => void;
  /**
   * Opened from outside, straight at one of its two ways in (the universe's new view, from a row of its list):
   * a telling of a work, or a work from scratch. Given at all, the dialog has no button of its own; `onDone`
   * hears when it is put away.
   */
  shown?: 'adapt' | 'scratch' | null;
  onDone?: () => void;
  /**
   * What the dialog says where the new view's words differ: what it is called (said at its head, since it opens
   * straight at its questions), what the work being retold and the asking of it are called, and what its notes promise.
   */
  words?: { name: string; adaptNote: string; scratchNote: string; source?: string; asking?: string };
}) {
  const driven = shown !== undefined;
  const [opened, setOpen] = useState(false);
  const open = driven ? Boolean(shown) : opened;
  const [chosen, setMode] = useState<'choose' | 'adapt' | 'scratch'>('choose');
  const mode = driven ? shown ?? 'choose' : chosen;
  const [sourceId, setSourceId] = useState('');
  const [type, setType] = useState('');
  const [audience, setAudience] = useState('');
  const [title, setTitle] = useState('');
  const [titled, setTitled] = useState(false);
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const box = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  // showModal, as the other New dialogs: the top layer, focus kept inside,
  // Escape closes it.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      // Opened from outside it arrives at its questions, and the keyboard goes to the first one not yet
      // answered: the form of a telling (what it retells was chosen where it was asked for), or a story's name.
      if (driven) el.querySelector<HTMLElement>(shown === 'adapt' ? '#newwork-form' : '#newwork-title')?.focus();
    }
    if (!open && el.open) el.close();
  }, [open, driven, shown]);

  const source = works.find((w) => w.id === sourceId) ?? null;
  const form = WORK_FORMATS.find((f) => f.key === type) ?? null;
  // An adaptation is offered a title from what it adapts and what it becomes,
  // until one is typed.
  const offered = mode === 'adapt' && source && form ? `${source.title}: ${form.one}` : '';
  const shownTitle = titled ? title : offered;

  const close = () => {
    setOpen(false);
    setMode('choose');
    setSourceId('');
    setType('');
    setAudience('');
    setTitle('');
    setTitled(false);
    setBrief('');
    setFailed(null);
    opener.current?.focus();
    onDone?.();
  };

  const start = (next: 'adapt' | 'scratch') => {
    setMode(next);
    setSourceId(next === 'adapt' ? selected?.id ?? works[0]?.id ?? '' : '');
    // Adapting asks which form rather than assuming one; a work of your own
    // starts as a story, as New work always has.
    setType(next === 'scratch' ? 'story' : '');
  };
  // Opened from outside: begin as choosing that way in would have, each time it is opened.
  const [begun, setBegun] = useState<string | null>(null);
  const beginning = driven && shown ? `${shown}:${selected?.id ?? ''}` : null;
  if (beginning !== begun) {
    setBegun(beginning);
    if (shown) {
      setSourceId(shown === 'adapt' ? selected?.id ?? works[0]?.id ?? '' : '');
      setType(shown === 'scratch' ? 'story' : '');
    }
  }

  const adapting = mode === 'adapt';
  const ready = Boolean(shownTitle.trim() && type && (!adapting || source));

  const create = async () => {
    if (!ready || busy) return;
    const name = shownTitle.trim();
    setBusy(true);
    setFailed(null);
    try {
      const made = await onCreate({
        title: name,
        type,
        audience,
        adaptedFromId: adapting ? source!.id : null,
        adaptation: adapting ? brief.trim() : '',
        brief: brief.trim(),
      });
      const said = adapting
        ? `${name} is made${made.partsMade ? `, with a part for each of the ${made.partsMade} in ${source!.title}` : ''}. `
          + 'What it is and a style for its pictures are being proposed; Collaborate on a part to write it.'
        : brief.trim()
          ? 'Writing what it is and proposing its parts. Both arrive below.'
          : `${name} is made.`;
      close();
      onCreated(made.id, driven ? brief.trim() : said);
    } catch (e) {
      // Said here, inside the dialog. Said only in the page's status line, it
      // sat behind the dialog, and Create looked like it did nothing at all.
      const raw = e instanceof Error ? e.message : String(e);
      const why = /failed to fetch|load failed|networkerror/i.test(raw)
        ? 'the server did not answer. It may be restarting; try again in a moment.'
        : raw;
      setFailed(why);
      onFailed(`Not created: ${why}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {!driven && (
        <button
          ref={opener}
          type="button"
          className="editorial-button editorial-button--secondary"
          onClick={() => setOpen(true)}
        >
          New work
        </button>
      )}

      <dialog ref={box} className="editorial-newrecord" aria-label={words?.name ?? 'New work'} onClose={close} onCancel={close}>
        {mode === 'choose' ? (
          <div className="editorial-newrecord__choices">
            <p className="editorial-newrecord__lead">New work</p>
            {works.length > 0 && (
              <button type="button" className="editorial-button editorial-newrecord__choice" onClick={() => start('adapt')}>
                <span className="editorial-newrecord__choice-name">
                  {selected ? `Adapt ${selected.title}` : 'Adapt a work'}
                </span>
                <span className="editorial-newrecord__choice-note">
                  Tell it again in another form: a graphic novel, a screenplay, a podcast. It
                  starts with a part for each of its parts, each written from the one it adapts.
                </span>
              </button>
            )}
            <button type="button" className="editorial-button editorial-newrecord__choice" onClick={() => start('scratch')}>
              <span className="editorial-newrecord__choice-name">Start from scratch</span>
              <span className="editorial-newrecord__choice-note">
                A new work of your own, in any form, from this universe&apos;s canon.
              </span>
            </button>
            <button type="button" className="editorial-link" onClick={close}>Never mind</button>
          </div>
        ) : (
          <form
            className="editorial-newrecord__form"
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
          >
            {driven && words?.name && <p className="editorial-newrecord__lead">{words.name}</p>}
            {adapting && (
              <>
                <label className="editorial-newrecord__label" htmlFor="newwork-source">{words?.source ?? 'Adapted from'}</label>
                <select
                  id="newwork-source"
                  className="editorial-field__select"
                  value={sourceId}
                  onChange={(e) => setSourceId(e.target.value)}
                >
                  {works.map((w) => (
                    <option key={w.id} value={w.id}>{`${w.title} (${formName(w.type).toLowerCase()})`}</option>
                  ))}
                </select>
              </>
            )}

            <label className="editorial-newrecord__label" htmlFor="newwork-form">
              {adapting ? 'As what?' : 'What form?'}
            </label>
            <select
              id="newwork-form"
              className="editorial-field__select"
              value={type}
              autoFocus={adapting}
              onChange={(e) => setType(e.target.value)}
            >
              {adapting && <option value="">Choose a form</option>}
              {WORK_FORMATS.map((f) => <option key={f.key} value={f.key}>{f.one}</option>)}
            </select>
            {form && <p className="editorial-newrecord__note">{form.note}</p>}

            <label className="editorial-newrecord__label" htmlFor="newwork-audience">For whom?</label>
            <select
              id="newwork-audience"
              className="editorial-field__select"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
            >
              {AUDIENCES.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
            </select>

            <label className="editorial-newrecord__label" htmlFor="newwork-title">What is it called?</label>
            <input
              id="newwork-title"
              className="editorial-field__input"
              value={shownTitle}
              autoFocus={!adapting}
              placeholder={driven
                ? (adapting ? 'Offered once a form is chosen, or your own' : 'Its title')
                : (adapting ? 'Chosen from what it adapts, or your own' : 'The Harrowed Veil')}
              onChange={(e) => { setTitle(e.target.value); setTitled(true); }}
            />

            <label className="editorial-newrecord__label" htmlFor="newwork-brief">
              {adapting ? words?.asking ?? 'Anything the adaptation should do? (optional)' : 'What should it be? (optional)'}
            </label>
            <textarea
              id="newwork-brief"
              className="editorial-field__input"
              rows={3}
              value={brief}
              placeholder={adapting
                ? "Keep the violence off the page; let Lyra's point of view carry the quiet chapters."
                : "A five-chapter story of the convoy's crossing, told from Mara's side"}
              onChange={(e) => setBrief(e.target.value)}
            />
            <p className="editorial-newrecord__note">
              {adapting
                ? words?.adaptNote ?? 'Held to for every part it writes. What it is and a style for its pictures are proposed as soon as it is made.'
                : words?.scratchNote ?? 'Given a description, what it is and its parts are proposed as soon as it is made.'}
            </p>

            {failed && <p className="editorial-field__failed" role="alert">{`Not created: ${failed}`}</p>}
            {/* What Create is waiting for, said where it was opened straight at its questions. */}
            {driven && !ready && <p className="editorial-newrecord__note">{adapting && !type ? 'Choose a form to go on.' : 'Give it a name to go on.'}</p>}

            <div className="editorial-field__actions">
              <button type="submit" className="editorial-button editorial-button--secondary" disabled={busy || !ready}>
                {busy ? 'Creating…' : 'Create'}
              </button>
              {driven
                ? <button type="button" className="editorial-link" onClick={close}>Never mind</button>
                : <button type="button" className="editorial-link" onClick={() => setMode('choose')}>Back</button>}
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
