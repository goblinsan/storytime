import type { ViewRef, ViewWork } from '../api';
import { WORK_FORMATS, formatLabel } from '../workFormats';

/**
 * The page the Stories heading of the list opens on, in the middle of the
 * universe's new view above the conversation: every work, by form.
 *
 * From the operator: "Works are the derivative consumable media of the
 * universe - games, campaigns, videos, graphic novels, audio books, novels,
 * shows, etc. So if i think about the Works category - several of them could
 * retell the same story and add specific elements." So each form has its own
 * part of the page, a telling says which story it retells, and a story says
 * what it has been retold as; both ways lead to the other.
 *
 * It works like the other pages in the middle: choosing a name opens it
 * beside, a double click goes to it.
 */

interface Props {
  works: ViewWork[];
  chosen: ViewRef | null;
  onChoose: (ref: ViewRef) => void;
  onGoIn: (ref: ViewRef) => void;
  /** Start a story of its own, or a telling of one there is. */
  onNew?: (from: ViewWork | null) => void;
}

const ORDER = new Map<string, number>(WORK_FORMATS.map((f, i) => [f.key, i]));

export default function WorksPage({ works, chosen, onChoose, onGoIn, onNew }: Props) {
  // A work by name, or by another word for it (a telling under its story is said by its form).
  const name = (ref: ViewRef, said: string = ref.name) => (
    <button
      type="button" className="editorial-link" aria-current={chosen?.kind === ref.kind && chosen.id === ref.id ? 'true' : undefined}
      title={said === ref.name ? undefined : ref.name} onClick={() => onChoose(ref)} onDoubleClick={() => onGoIn(ref)}
    >
      {said}
    </button>
  );
  // The forms there are works in, in the order forms are always listed.
  const forms = [...new Set(works.map((w) => w.type))].sort((a, b) => (ORDER.get(a) ?? 99) - (ORDER.get(b) ?? 99));
  const stands = (w: ViewWork) => (w.parts === 0
    ? `No ${w.partsWord} yet`
    : `${w.parts} ${w.parts === 1 ? w.partWord : w.partsWord}, ${w.written === w.parts ? 'all written' : w.written === 0 ? 'none written yet' : `${w.written} written`}`);

  return (
    <section className="uv-page" aria-label="Stories">
      <p className="uv-map__hint">Choose a name to open its details. Double-click to go to it.</p>
      {/* At the head of the page, where it is in sight: at its foot it was below the fold. */}
      {onNew && <div><button type="button" className="editorial-button editorial-button--secondary" onClick={() => onNew(null)}>New story</button></div>}
      {works.length === 0 && <p className="uv-page__none">Nothing is told in this universe yet. A story can begin from one line.</p>}
      {forms.map((type) => (
        <section key={type} className="uv-page__part" aria-label={formatLabel(type)}>
          <h2 className="uv-page__label">{formatLabel(type)}</h2>
          <ul className="uv-page__list">
            {works.filter((w) => w.type === type).map((w) => (
              <li key={w.id} className="uv-page__entry">
                <h3 className="uv-page__name">{name({ kind: 'story', id: w.id, name: w.title })}</h3>
                <p className="uv-page__prose">
                  {w.retells && <><span className="uv-page__word">A telling of </span>{name({ kind: 'story', id: w.retells.id, name: w.retells.title })}. </>}
                  {stands(w)}{!w.audience ? '' : /^all ages$/i.test(w.audience) ? ', for all ages' : `, rated ${w.audience}`}.
                </p>
                {w.brief && <p className="uv-page__prose">{w.brief}</p>}
                {/* What it has been retold as, and the way to retell it again, on one quiet line: a telling is not
                    retold from here, since a new telling is made of the story itself. */}
                {w.tellings.length > 0 && (
                  <p className="uv-page__prose">
                    {w.tellings.length > 0 && (
                      <>
                        <span className="uv-page__word">Told as </span>
                        {w.tellings.map((t, i) => (
                          <span key={t.id} className="uv-page__one">{name({ kind: 'story', id: t.id, name: t.title }, t.form.toLowerCase())}{i < w.tellings.length - 1 ? ',' : '.'} </span>
                        ))}
                      </>
                    )}
                  </p>
                )}
                {/* A button, so it is not taken for another name on the line above. */}
                {onNew && !w.retells && (
                  <div><button type="button" className="editorial-button editorial-button--ghost" aria-label={`New telling of ${w.title}`} onClick={() => onNew(w)}>New telling</button></div>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
