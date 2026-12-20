import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ViewItem } from '../api';
import { mediaUrl } from '../mediaUrl';
import { viewPath } from '../paths';
import { toParagraphs } from '../readerText';
import { AboutPlace, FoundAt, Holders } from './Found';
import RemoveFaith from './RemoveFaith';
import Shelf from './Shelf';
import StoryPlan from './StoryPlan';
import Telling from './Telling';

/**
 * The record of whatever is in view in the universe's new view
 * (docs/story-shaping-plan.md), as it is recorded: a character, a place, an
 * event, a group, a creature, a technology, a picture or map, a story, a
 * chapter. Pictures are shown whole at their own shape. Anything it names can
 * be put in view in turn. It is "The record" in the panel beside the
 * conversation (components/FocusPanel.tsx), which gives it its heading.
 *
 * Some things are set here directly and not through the conversation, since
 * each is a link or a choice and not words: where a creature is found, the
 * creatures found at a place, who rules a place and who contests it, who
 * holds a faith, and the category a technology is listed under. `onChanged`
 * is told when one changes, so what is shown is read again.
 *
 * A story's record runs from the top down, as a story is shaped: its seed and
 * premise, what is decided and still open, its plan (the arc it follows, with
 * its acts), then its chapters and tellings. A telling's leads with what it is
 * a telling of, and what in it is its own.
 */


interface Props { item: ViewItem; universeId: string; onChanged?: () => void }

export default function InView({ item, universeId, onChanged }: Props) {
  const to = (kind: string, id: string) => viewPath(universeId, kind, id);
  const chips = (refs: Array<{ kind: string; id: string; name: string; note?: string }>) => (
    <div className="uv-chips">
      {/* The same person can be tied twice (family, and guardian of), so the place in the list keeps keys apart. */}
      {refs.map((r, i) => <Link key={`${r.kind}:${r.id}:${i}`} className="uv-chip" to={to(r.kind, r.id)} title={r.note || undefined}>{r.name}</Link>)}
    </div>
  );
  const section = (label: string, body: ReactNode) => (
    <section className="uv-section"><h2 className="uv-section__label">{label}</h2>{body}</section>
  );

  // The ties that end at this record and have a run of their own above (who holds a faith, who rules a place
  // or contests it) are not said a second time under Ties.
  const ties = (item.ties ?? []).filter((t) => t.outward || !['follows', 'rules', 'contests'].includes(t.type));

  // The beats of its story's structure a chapter in view carries.
  const carried = item.kind === 'chapter' && item.position ? (item.structure?.beats ?? []).filter((b) => b.chapter === item.position!.number) : [];

  let body: ReactNode = null;
  if (item.kind === 'picture' || item.kind === 'map') {
    body = (
      <>
        {item.picture && <img className="uv-picture uv-picture--large" src={mediaUrl(item.picture.url)} alt={item.caption || item.name} />}
        {item.caption && <p className="uv-caption">{item.caption}</p>}
        {item.subject && section('Of', chips([item.subject]))}
        {item.picture && <a className="editorial-link" href={mediaUrl(item.picture.url)} target="_blank" rel="noreferrer">Open full size</a>}
      </>
    );
  } else if (item.kind === 'story') {
    body = (
      <>
        {item.telling && <Telling universeId={universeId} telling={item.telling} onChanged={onChanged} />}
        {item.seed && <p className="uv-seed">{item.seed}</p>}
        {item.premise && section('Premise', <p className="uv-section__prose">{item.premise}</p>)}
        {item.decisions?.length ? section('Decided', <ul className="uv-bullets">{item.decisions.map((d) => <li key={d}>{d}</li>)}</ul>) : null}
        {item.openQuestions?.length ? section('Open questions', <ul className="uv-bullets">{item.openQuestions.map((q) => <li key={q.text}>{q.text}</li>)}</ul>) : null}
        <StoryPlan universeId={universeId} story={item} onChanged={onChanged} />
        {item.chapters?.length ? section('Chapters', (
          <ol className="uv-chapters">{item.chapters.map((c) => (
            <li key={c.id}><Link className="uv-chip" to={to('chapter', c.id)}>{c.title}</Link>{c.proseLength ? null : <span className="uv-muted"> no prose yet</span>}</li>
          ))}</ol>
        )) : section('Chapters', <p className="uv-muted">None yet.</p>)}
        {item.tellings?.length ? section('Tellings', chips(item.tellings.map((t) => ({ kind: 'story', id: t.id, name: t.title })))) : null}
        {item.startedFrom?.length ? section('Started from', chips(item.startedFrom)) : null}
      </>
    );
  } else if (item.kind === 'chapter') {
    body = (
      <>
        <p className="uv-meta">
          In <Link className="editorial-link" to={to('story', item.story!.id)}>{item.story!.name}</Link>{item.act ? `, ${item.act}` : ''}
          {item.previous && <> · <Link className="editorial-link" to={to('chapter', item.previous.id)}>Previous: {item.previous.title}</Link></>}
          {item.next && <> · <Link className="editorial-link" to={to('chapter', item.next.id)}>Next: {item.next.title}</Link></>}
        </p>
        {/* A part of a telling says so, and which chapter of the story it retells: two chapters can share a name. */}
        {item.tellingOf && (
          <p className="uv-meta">
            {item.retells
              ? <>Retells <Link className="editorial-link" to={to('chapter', item.retells.id)}>chapter {item.retells.number}</Link> of </>
              : <>A part of a telling of </>}
            <Link className="editorial-link" to={to('story', item.tellingOf.id)}>{item.tellingOf.name}</Link>
            {item.retells ? '' : ', set against no one chapter of it'}.
          </p>
        )}
        {/* The beats of its story's structure this chapter carries: the same its place on the drawing says. */}
        {carried.length > 0 && section(`In ${item.structure!.name}, it carries`, (
          <ul className="uv-bullets">{carried.map((b) => <li key={b.key}>{b.name}{b.how ? `: ${b.how}` : ''}</li>)}</ul>
        ))}
        {item.summary && section('What happens', <p className="uv-section__prose">{item.summary}</p>)}
        {item.prose
          ? <div className="uv-reading">{toParagraphs(item.prose).map((p) => <p key={p.index}>{p.text}</p>)}</div>
          : <p className="uv-muted">No prose yet.</p>}
      </>
    );
  } else {
    body = (
      <>
        {item.pictures?.length ? (
          <div className="uv-pictures">
            {item.pictures.map((p) => (
              <Link key={p.id} className="uv-picture-link" to={to('picture', p.id)} title={p.title}>
                <img className="uv-picture" src={mediaUrl(p.url)} alt={p.title || item.name} />
              </Link>
            ))}
          </div>
        ) : null}
        {item.kind === 'technology' && <Shelf universeId={universeId} technology={item} onChanged={onChanged} />}
        {item.kind === 'creature' && <FoundAt universeId={universeId} creature={item} onChanged={onChanged} />}
        {/* At the head of a place's record, not under it: who rules it, who contests it, the creatures found there. */}
        {item.kind === 'place' && <AboutPlace universeId={universeId} place={item} onChanged={onChanged} />}
        {item.kind === 'religion' && (
          <Holders universeId={universeId} to={{ kind: 'religion', id: item.id }} type="follows" label="Held by" none="Nobody is recorded as holding it yet."
            add="Add who holds it" among={['society', 'place', 'character']} held={item.held ?? []} onChanged={onChanged} />
        )}
        {item.written?.length ? section("What's written", (
          <dl className="uv-written">{item.written.map((f) => (
            <div key={f.label} className="uv-written__row"><dt>{f.label}</dt><dd className="uv-written__prose">{f.value}</dd></div>
          ))}</dl>
        )) : section("What's written", <p className="uv-muted">Nothing is written yet. Ask about it.</p>)}
        {item.parent ? section('Inside', chips([{ kind: item.kind, id: item.parent.id, name: item.parent.name }])) : null}
        {item.inside?.length ? section(item.kind === 'event' ? 'What happened inside it' : 'Places inside', chips(item.inside.map((x) => ({ kind: item.kind, id: x.id, name: x.name })))) : null}
        {item.place ? section('Where', chips([{ kind: 'place', id: item.place.id, name: item.place.name }])) : null}
        {item.events?.length ? section('Events', chips(item.events.map((x) => ({ kind: 'event', id: x.id, name: x.name })))) : null}
        {ties.length ? section('Ties', chips(ties.map((t) => ({ ...t.other, name: `${t.other.name} · ${t.type.replace(/_/g, ' ')}`, note: t.notes })))) : null}
        {item.mentionedIn?.length ? section('Mentioned in', chips(item.mentionedIn.map((m) => ({ kind: 'story', id: m.id, name: `${m.title} · ${m.chapters} chapter${m.chapters === 1 ? '' : 's'}` })))) : null}
        {item.kind === 'religion' && <RemoveFaith universeId={universeId} faith={{ id: item.id, name: item.name }} onChanged={onChanged} />}
      </>
    );
  }

  return <div className="uv-inview__body">{body}</div>;
}
