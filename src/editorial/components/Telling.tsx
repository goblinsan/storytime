import { Link } from 'react-router-dom';
import type { StoryTelling } from '../api';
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
 * are its own (what it adds), and which chapters of the story it leaves out.
 */

const titleOf = (title: string) => title.replace(/^Chapter \d+:\s*/i, '');
const article = (form: string) => (/^[aeiou]/i.test(form) ? 'An' : 'A');

export default function Telling({ universeId, telling }: { universeId: string; telling: StoryTelling }) {
  const own = telling.parts.filter((p) => !p.retells);
  return (
    <section className="uv-section">
      <h2 className="uv-section__label">A telling</h2>
      <p className="uv-plan__prose">
        {article(telling.form)} {telling.form.toLowerCase()} of{' '}
        <Link className="editorial-link" to={viewPath(universeId, 'story', telling.of.id)}>{telling.of.name}</Link>
        {telling.audience ? `, for ${telling.audience}` : ''}.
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
                <span className="uv-telling__what">
                  {p.retells
                    ? <>retells <Link className="editorial-link" to={viewPath(universeId, 'chapter', p.retells.id)}>chapter {p.retells.number}</Link></>
                    : 'its own'}
                  {p.written ? '' : ', not written yet'}
                </span>
              </li>
            ))}
          </ol>
          <p className="uv-plan__note">
            {own.length === 0
              ? `Every one retells a chapter of ${telling.of.name}: nothing here is its own yet.`
              : `${own.length} of its ${telling.parts.length} ${telling.parts.length === 1 ? telling.partWord : telling.partsWord} ${own.length === 1 ? 'is' : 'are'} its own, retelling no one chapter of ${telling.of.name}.`}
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
