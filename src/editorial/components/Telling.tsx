import { useState } from 'react';
import { Link } from 'react-router-dom';
import { editorialApi, type StoryTelling } from '../api';
import { viewPath } from '../paths';

/**
 * What a telling is made of, at the head of its record: the story it retells,
 * its form and who it is for, what was asked of it, and its parts set against
 * the story's chapters.
 *
 * From the operator: works "are the derivative consumable media of the
 * universe - games, campaigns, videos, graphic novels, audio books, novels,
 * shows... several of them could retell the same story and add specific
 * elements". So a telling says which of its parts retell a chapter and which
 * retell no one chapter (what it adds), and which chapters of the story it
 * leaves out.
 *
 * Which chapter a part retells is a link, and so is set here by hand. A
 * telling made of a story starts with a part for each chapter, each linked;
 * one reshaped since, or written before it was made a telling, has parts
 * linked to nothing, which is not the same as their being its own. So it says
 * "no one chapter", and each part has a chooser.
 */

const titleOf = (title: string) => title.replace(/^Chapter \d+:\s*/i, '');
const article = (form: string) => (/^[aeiou]/i.test(form) ? 'An' : 'A');
/** Who it is for, as it is said after its form: "for all ages", "rated PG-13". */
const audienceOf = (audience: string) => (!audience ? '' : /^all ages$/i.test(audience) ? ', for all ages' : `, rated ${audience}`);

export default function Telling({ universeId, telling, onChanged }: { universeId: string; telling: StoryTelling; onChanged?: () => void }) {
  const own = telling.parts.filter((p) => !p.retells);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const link = async (partId: string, chapterId: string | null) => {
    setBusy(true);
    setFailed(null);
    try {
      await editorialApi.setChapterRetells(universeId, partId, chapterId);
      onChanged?.();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'That could not be kept.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="uv-section">
      <h2 className="uv-section__label">A telling</h2>
      <p className="uv-plan__prose">
        {article(telling.form)} {telling.form.toLowerCase()} of{' '}
        <Link className="editorial-link" to={viewPath(universeId, 'story', telling.of.id)}>{telling.of.name}</Link>
        {audienceOf(telling.audience)}.
      </p>
      <dl className="uv-written">
        <div className="uv-written__row">
          <dt>What was asked of it</dt>
          <dd className="uv-written__prose">{telling.asked || 'Nothing in particular was asked of it when it was made.'}</dd>
        </div>
      </dl>
      {telling.parts.length > 0 ? (
        <>
          <h3 className="uv-plan__acthead">Its {telling.partsWord}, against the story</h3>
          <ol className="uv-telling__parts">
            {telling.parts.map((p) => (
              <li key={p.id} className="uv-telling__part">
                <Link className="editorial-link" to={viewPath(universeId, 'chapter', p.id)}>{p.number}. {titleOf(p.title)}</Link>
                <label className="uv-telling__what">
                  retells
                  <select className="uv-select" aria-label={`The chapter of ${telling.of.name} that ${p.number}. ${titleOf(p.title)} retells`} disabled={busy}
                    value={p.retells?.id ?? ''} onChange={(e) => void link(p.id, e.target.value || null)}>
                    <option value="">No one chapter</option>
                    {telling.chapters.map((c) => <option key={c.id} value={c.id}>{c.number}. {titleOf(c.title)}</option>)}
                  </select>
                  {p.written ? '' : 'not written yet'}
                </label>
              </li>
            ))}
          </ol>
          {failed && <p className="uv-found__failed" role="alert">{failed}</p>}
          <p className="uv-plan__note">
            {own.length === 0
              ? `Every one retells a chapter of ${telling.of.name}.`
              : `${own.length} of its ${telling.parts.length} ${telling.parts.length === 1 ? telling.partWord : telling.partsWord} ${own.length === 1 ? 'retells' : 'retell'} no one chapter of ${telling.of.name}: what this telling adds, or not set against the story yet.`}
          </p>
        </>
      ) : (
        <p className="uv-plan__note">It has no {telling.partsWord} yet.</p>
      )}
      {telling.leftOut.length > 0 && (
        <p className="uv-plan__where">
          Of {telling.of.name}, it has no {telling.partWord} for:{' '}
          {telling.leftOut.map((c, i) => (
            <span key={c.id}>{i > 0 && ', '}<Link className="editorial-link" to={viewPath(universeId, 'chapter', c.id)}>{c.number}. {titleOf(c.title)}</Link></span>
          ))}
          .
        </p>
      )}
    </section>
  );
}
