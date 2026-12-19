import { Link } from 'react-router-dom';
import { useContext } from 'react';
import { PreviewArt, storyArt } from '../looks/art';
import { mediaUrl } from '../mediaUrl';
import type { TreeStory } from '../api';
import { viewPath } from '../paths';

/**
 * The universe's stories side by side (docs/story-shaping-plan.md, step 3):
 * each with where it stands, so the author can see where their stories are
 * and choose the thread to take up. Large in "the universe as a whole", with
 * each premise; compact above a story zoomed out, the one in view marked.
 */

interface Props { universeId: string; stories: TreeStory[]; current?: string | null; size: 'large' | 'compact' }

const TELLING: Record<string, string> = { graphic_novel: 'a graphic novel', illustrated_novel: 'an illustrated novel', storybook: 'a storybook', story: 'a story' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Text cut at a word, near `most` characters. */
const clip = (text: string, most: number) => {
  if (text.length <= most) return text;
  const cut = text.slice(0, most);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), most * 0.6)).replace(/[\s,;:.]+$/, '')}…`;
};
/** When a story was last worked on, in words. */
function lastWorked(touched: string | null | undefined, now = new Date()) {
  const at = touched ? new Date(touched) : null;
  if (!at || Number.isNaN(at.getTime())) return '';
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return 'Worked on today';
  if (days === 1) return 'Worked on yesterday';
  return `Last worked on ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })}`;
}

/** Where a story stands, in a line. */
function where(s: TreeStory) {
  const chapters = s.chapters.length;
  const parts = [
    chapters
      ? (s.written === chapters ? `${plural(chapters, 'chapter')} written` : `${s.written ?? 0} of ${plural(chapters, 'chapter')} written`)
      : s.seed || s.decisions ? `A seed${s.decisions ? ` and ${plural(s.decisions, 'decision')}` : ''}; no chapters yet` : 'Not begun',
    ...(s.openQuestions ? [plural(s.openQuestions, 'open question')] : []),
  ];
  return parts.join('; ');
}

export default function StoryShelf({ universeId, stories, current = null, size }: Props) {
  const pictures = useContext(PreviewArt);
  if (!stories.length) return <p className="uv-muted uv-shelf__empty">No stories yet. Ask for one in the conversation, or start one from anything in the universe.</p>;
  return (
    <nav className={size === 'large' ? 'uv-shelf uv-shelf--large' : 'uv-shelf uv-shelf--compact'} aria-label="Your stories">
      {size === 'large' && <h2 className="uv-shelf__title">Your stories</h2>}
      <ul className="uv-shelf__list">
        {stories.map((s) => {
          const art = size === 'large' && pictures.length ? storyArt(s, pictures) : null;
          return (
            <li key={s.id} className="uv-shelf__item">
            <Link className="uv-shelf__story" aria-current={current === s.id ? 'page' : undefined} to={viewPath(universeId, 'story', s.id)}>
              {art && <img key={art.id} className="look-cover" alt="" src={mediaUrl(art.url)} width={art.width ?? undefined} height={art.height ?? undefined} onError={e => { e.currentTarget.hidden = true; }} />}
              <span className="uv-shelf__name">{s.title}</span>
              <span className="uv-shelf__where">{where(s)}</span>
              {size === 'large' && (s.tellings.length > 0 || lastWorked(s.touched)) && (
                <span className="uv-shelf__aside">
                  {[s.tellings.length ? `Told as ${s.tellings.map((t) => TELLING[t.type] ?? t.type.replace(/_/g, ' ')).join(' and ')}` : '', lastWorked(s.touched)].filter(Boolean).join('. ')}
                </span>
              )}
              {size === 'large' && s.premise && <span className="uv-shelf__premise">{clip(s.premise, 220)}</span>}
            </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
