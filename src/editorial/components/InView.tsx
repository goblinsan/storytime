import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ViewItem } from '../api';
import { mediaUrl } from '../mediaUrl';
import { viewPath } from '../paths';
import { toParagraphs } from '../readerText';

/**
 * Whatever is in view in the universe's new view (docs/story-shaping-plan.md),
 * shown for what it is: a character, a place, an event, a group, a creature, a
 * technology, a picture or map, a story, a chapter. Pictures are shown whole
 * at their own shape. Anything it names can be put in view in turn.
 */

const KIND_WORD: Record<string, string> = {
  character: 'Character', place: 'Place', event: 'Event', society: 'Society', creature: 'Creature',
  technology: 'Technology', picture: 'Picture', map: 'Map', story: 'Story', chapter: 'Chapter',
};

interface Props { item: ViewItem; universeId: string }

export default function InView({ item, universeId }: Props) {
  const [folded, setFolded] = useState(false);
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
        {item.seed && <p className="uv-seed">{item.seed}</p>}
        {item.premise && section('Premise', <p className="uv-section__prose">{item.premise}</p>)}
        {item.decisions?.length ? section('Decided', <ul className="uv-bullets">{item.decisions.map((d) => <li key={d}>{d}</li>)}</ul>) : null}
        {item.openQuestions?.length ? section('Open questions', <ul className="uv-bullets">{item.openQuestions.map((q) => <li key={q.text}>{q.text}</li>)}</ul>) : null}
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
        {item.written?.length ? section("What's written", (
          <dl className="uv-written">{item.written.map((f) => (
            <div key={f.label} className="uv-written__row"><dt>{f.label}</dt><dd className="uv-written__prose">{f.value}</dd></div>
          ))}</dl>
        )) : section("What's written", <p className="uv-muted">Nothing is written yet. Ask about it.</p>)}
        {item.parent ? section('Inside', chips([{ kind: item.kind, id: item.parent.id, name: item.parent.name }])) : null}
        {item.inside?.length ? section(item.kind === 'event' ? 'What happened inside it' : 'Places inside', chips(item.inside.map((x) => ({ kind: item.kind, id: x.id, name: x.name })))) : null}
        {item.place ? section('Where', chips([{ kind: 'place', id: item.place.id, name: item.place.name }])) : null}
        {item.events?.length ? section('Events', chips(item.events.map((x) => ({ kind: 'event', id: x.id, name: x.name })))) : null}
        {item.ties?.length ? section('Ties', chips(item.ties.map((t) => ({ ...t.other, name: `${t.other.name} · ${t.type.replace(/_/g, ' ')}`, note: t.notes })))) : null}
        {item.mentionedIn?.length ? section('Mentioned in', chips(item.mentionedIn.map((m) => ({ kind: 'story', id: m.id, name: `${m.title} · ${m.chapters} chapter${m.chapters === 1 ? '' : 's'}` })))) : null}
      </>
    );
  }

  return (
    <section className={`uv-inview${folded ? ' uv-inview--folded' : ''}`} aria-label={`In view: ${item.name}`}>
      <header className="uv-inview__head">
        <div>
          <span className="uv-kind">{KIND_WORD[item.kind] ?? item.kind}{item.detail ? ` · ${item.detail}` : ''}</span>
          <h1 className="uv-inview__title">{item.name}</h1>
        </div>
        <button type="button" className="editorial-button editorial-button--ghost" aria-expanded={!folded} onClick={() => setFolded(!folded)}>{folded ? 'Show' : 'Fold'}</button>
      </header>
      {!folded && <div className="uv-inview__body">{body}</div>}
    </section>
  );
}
