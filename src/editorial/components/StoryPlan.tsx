import { useState } from 'react';
import { Link } from 'react-router-dom';
import { editorialApi, type ViewItem } from '../api';
import { viewPath } from '../paths';

/**
 * A story's plan, on the story's own record: the arc it follows. What it is in
 * brief, its throughline, what is kept out of it, and its acts with their
 * beats and the chapters placed in each.
 *
 * From the operator: arcs "were meant to help develop the core pacing of the
 * story, but never really was incorporated very well". So the plan is read
 * here, on the story, and not in a section of its own; the collaborator is
 * given it whenever the story or a chapter of it is in view, and changes its
 * words when asked, as changes to keep.
 *
 * What is set here by hand is what is a choice and not words: which plan the
 * story follows (one of the universe's, or none), starting one of its own, a
 * new act, and the act each chapter is placed in. What is started by mistake
 * can be taken back while nothing is written of it: an empty act is removed
 * here, and a plan that is only a name goes when the story stops following it.
 */

interface Props { universeId: string; story: ViewItem; onChanged?: () => void }

const titleOf = (title: string) => title.replace(/^Chapter \d+:\s*/i, '');

export default function StoryPlan({ universeId, story, onChanged }: Props) {
  const plan = story.plan ?? null;
  const plans = story.plans ?? [];
  const chapters = story.chapters ?? [];
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const run = async (what: () => Promise<unknown>) => {
    setBusy(true);
    setFailed(null);
    try {
      await what();
      onChanged?.();
    } catch (e) {
      setFailed(e instanceof Error ? e.message : 'That could not be kept.');
    } finally {
      setBusy(false);
    }
  };
  // The act each chapter is placed in, by the chapter's place in the story (1, 2, 3).
  const actOf = new Map<number, string>();
  for (const act of plan?.acts ?? []) for (const n of act.chapters) actOf.set(n, act.id);
  const chapter = (n: number) => chapters[n - 1];

  return (
    <section className="uv-section">
      <h2 className="uv-section__label">Its plan</h2>
      <label className="uv-found__add">
        <span className="uv-found__addlabel">The plan it follows</span>
        <select className="uv-select" value={plan?.id ?? ''} disabled={busy} onChange={(e) => void run(() => editorialApi.setPlan(universeId, story.id, e.target.value || null))}>
          <option value="">None</option>
          {/* Each plan with whose it is, so another story's plan is not taken for a spare one. */}
          {plans.map((p) => {
            const others = (p.followedBy ?? []).filter((t) => t !== story.name);
            return <option key={p.id} value={p.id}>{p.title}{others.length ? ` (${others[0]}${others.length > 1 ? ` and ${others.length - 1} more` : ''})` : ''}</option>;
          })}
        </select>
      </label>
      {/* Starting a plan is a press of its own, never a slip of a list: where it has none, or shares another's. */}
      {(!plan || plan.sharedWith.length > 0) && (
        <div className="uv-plan__ask">
          <button type="button" className="editorial-button editorial-button--secondary" disabled={busy} onClick={() => void run(() => editorialApi.setPlan(universeId, story.id, 'new'))}>
            Start a plan of its own
          </button>
        </div>
      )}
      {failed && <p className="uv-found__failed" role="alert">{failed}</p>}
      {!plan ? (
        <p className="uv-plan__note">
          It follows no plan yet. A plan says what the story is about underneath what happens, what is kept out of it, and its acts with their beats. The collaborator works from it.
        </p>
      ) : (
        <>
          {plan.sharedWith.length > 0 && (
            <p className="uv-plan__note">
              Shared with{' '}
              {plan.sharedWith.map((w, i) => (
                <span key={w.id}>{i > 0 && (i === plan.sharedWith.length - 1 ? ' and ' : ', ')}<Link className="editorial-link" to={viewPath(universeId, 'story', w.id)}>{w.title}</Link></span>
              ))}
              . A change to it is a change for {plan.sharedWith.length === 1 ? 'that too' : 'those too'}.
            </p>
          )}
          <dl className="uv-written uv-plan__words">
            {plan.brief && <div className="uv-written__row"><dt>In brief</dt><dd className="uv-written__prose">{plan.brief}</dd></div>}
            {plan.throughline && <div className="uv-written__row"><dt>Throughline</dt><dd className="uv-written__prose">{plan.throughline}</dd></div>}
            {plan.keptOut.length > 0 && (
              <div className="uv-written__row">
                <dt>Kept out of it</dt>
                <dd><ul className="uv-bullets">{plan.keptOut.map((k) => <li key={k}>{k}</li>)}</ul></dd>
              </div>
            )}
          </dl>
          {!plan.brief && !plan.throughline && !plan.keptOut.length && (
            <p className="uv-plan__note">
              Nothing is written of it yet. Tell the collaborator what the story is about underneath, and what to keep out of it.
              {plan.acts.length === 0 && plan.sharedWith.length === 0 ? ' Chosen by mistake? Set the plan back to None, and this empty one is removed.' : ''}
            </p>
          )}
          {plan.acts.map((act) => (
            <div key={act.id} className="uv-plan__act">
              <h3 className="uv-plan__acthead">Act {act.number}{act.title ? `: ${act.title}` : ''}</h3>
              {/* Where the author wrote that it falls, until chapters are placed in it: after that the chapters are
                  the fact, and the note may be about another telling of the same plan. */}
              {act.span && act.chapters.length === 0 && <p className="uv-plan__where">Where it falls: {act.span}</p>}
              {act.summary && <p className="uv-plan__prose">{act.summary}</p>}
              {act.beats.length > 0 && <ul className="uv-bullets">{act.beats.map((b) => <li key={b}>{b}</li>)}</ul>}
              {!act.summary && !act.beats.length && (
                <p className="uv-plan__note">
                  Nothing is written of it yet. Ask the collaborator to shape it.
                  {/* An act with nothing in it can be taken back here; one with words or chapters cannot. */}
                  {!act.span && act.chapters.length === 0 && (
                    <> <button type="button" className="editorial-link" disabled={busy} aria-label={`Remove act ${act.number}`} onClick={() => void run(() => editorialApi.removePlanAct(universeId, story.id, act.id))}>Remove it</button></>
                  )}
                </p>
              )}
              <p className="uv-plan__where">
                {act.chapters.length ? 'Chapters: ' : 'No chapter is placed in it yet.'}
                {act.chapters.map((n, i) => {
                  const c = chapter(n);
                  return c ? <span key={c.id}>{i > 0 && ', '}<Link className="editorial-link" to={viewPath(universeId, 'chapter', c.id)}>{n}. {titleOf(c.title)}</Link></span> : null;
                })}
              </p>
            </div>
          ))}
          <div className="uv-plan__ask">
            <button type="button" className="editorial-button editorial-button--secondary" disabled={busy} onClick={() => void run(() => editorialApi.addPlanAct(universeId, story.id))}>Add an act</button>
            <span className="uv-plan__note">To change its words, ask in the conversation: the collaborator makes the change, for you to keep.</span>
          </div>
          {plan.acts.length > 0 && chapters.length > 0 && (
            <div className="uv-plan__act">
              <h3 className="uv-plan__acthead">Where each chapter sits</h3>
              <ul className="uv-plan__chapters">
                {chapters.map((c, i) => (
                  <li key={c.id} className="uv-plan__chapter">
                    <label className="uv-found__add">
                      <span className="uv-plan__chaptername">{i + 1}. {titleOf(c.title)}</span>
                      <select className="uv-select" value={actOf.get(i + 1) ?? ''} disabled={busy} aria-label={`The act chapter ${i + 1} is placed in`}
                        onChange={(e) => void run(() => editorialApi.setChapterAct(universeId, c.id, e.target.value || null))}>
                        <option value="">In no act</option>
                        {plan.acts.map((a) => <option key={a.id} value={a.id}>Act {a.number}{a.title ? `: ${a.title}` : ''}</option>)}
                      </select>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
