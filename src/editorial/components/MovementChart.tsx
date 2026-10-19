import type { KeyboardEvent } from 'react';
import type { Movement } from '../api';

/**
 * A story's movement, drawn (docs/story-shaping-plan.md, step 3): its chapters
 * across, each main character's thread through the chapters they are in,
 * drawn together where they meet, and the turning points on them, by name.
 * Layers add the stakes across the top (the story arc), a mark where a
 * character's arc breaks, and themes as bands along their threads; their words
 * are written under the chart (StoryMovement), so the drawing stays legible.
 * What is left open after the last chapter is dashed; continuity questions are
 * marked at their chapter. A chapter or a turning point can be chosen, and
 * opens in the panel beside.
 */

export interface Layers { turns: boolean; story: boolean; themes: boolean; arcs: string[] }

interface Props {
  movement: Movement;
  chapters: Array<{ id: string; number: number; title: string }>;
  layers: Layers;
  picked: number | null;
  onPick: (chapter: number) => void;
}

const W = 1000;
const LEFT = 132;
const GAP = 60;
const NEAR = 26;
/** Words to lines of about `most` characters, for text on a chart. */
const wrap = (text: string, most: number, lines = 2) => {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if ((`${line} ${word}`).trim().length > most && line) { out.push(line); line = word; } else line = `${line} ${word}`.trim();
  }
  if (line) out.push(line);
  return out.length > lines ? [...out.slice(0, lines - 1), `${out.slice(lines - 1).join(' ').slice(0, most - 1)}…`] : out;
};

export default function MovementChart({ movement, chapters, layers, picked, onPick }: Props) {
  const n = chapters.length;
  const open = movement.unshaped.length > 0;
  const right = open ? 150 : 48;
  const x = (c: number) => (n === 1 ? LEFT + (W - LEFT - right) / 2 : LEFT + ((c - 1) * (W - LEFT - right)) / (n - 1));
  const afterX = W - 70;
  const top = layers.story ? 104 : 30;
  const y0 = top + 56;
  const threads = movement.threads;
  const lane = (k: number) => y0 + k * GAP;
  const height = lane(Math.max(0, threads.length - 1)) + 118;

  // Where each thread is in each chapter it is in: on its own lane, or drawn
  // in beside the first thread where it meets it.
  const meets = (c: number, a: string, b: string) => movement.meetings.some((m) => m.chapter === c && m.threads.includes(a) && m.threads.includes(b));
  const yOf = (k: number, c: number) => {
    if (k === 0) return y0;
    const t = threads[k].name;
    if (!meets(c, threads[0].name, t)) return lane(k);
    const near = threads.slice(1, k + 1).filter((o) => meets(c, threads[0].name, o.name)).length;
    return y0 + near * NEAR;
  };
  const points = threads.map((t, k) => t.chapters.map((c) => ({ c, x: x(c), y: yOf(k, c) })));
  const pathOf = (ps: Array<{ x: number; y: number }>) => ps.map((p, i) => {
    if (i === 0) return `M${p.x} ${p.y}`;
    const q = ps[i - 1];
    const mid = (q.x + p.x) / 2;
    return `C ${mid} ${q.y}, ${mid} ${p.y}, ${p.x} ${p.y}`;
  }).join(' ');
  const threadIndex = new Map(threads.map((t, k) => [t.name, k]));
  const at = (name: string, c: number) => {
    const k = threadIndex.get(name) ?? 0;
    return { x: x(c), y: yOf(k, c), k };
  };

  // The stakes, as a line across the top: high stakes higher.
  const stakes = movement.tension.map((v, i) => ({ x: x(i + 1), y: 46 + (1 - v) * 48 }));
  const choose = (c: number) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(c); } };

  return (
    <svg className="uv-mv" viewBox={`0 0 ${W} ${height}`} role="img" aria-label={`How it moves across its ${n} chapters${movement.question ? `: ${movement.question}` : ''}`}>
      {layers.story && (
        <g>
          <text className="uv-mv__band" x="14" y="50">STAKES</text>
          <text className="uv-mv__note" x="14" y="64">higher is higher</text>
          <path className="uv-mv__stakes" d={pathOf(stakes)} />
          {stakes.map((p, i) => <circle key={i} className="uv-mv__stake" cx={p.x} cy={p.y} r="2.5" />)}
        </g>
      )}

      {/* Chapters, placed where they happen; each can be chosen. */}
      {chapters.map((ch) => (
        <g key={ch.id} className={picked === ch.number ? 'uv-mv__chapter uv-mv__chapter--picked' : 'uv-mv__chapter'}
          role="button" tabIndex={0} aria-pressed={picked === ch.number} aria-label={`Chapter ${ch.number}: ${ch.title}`}
          onClick={() => onPick(ch.number)} onKeyDown={choose(ch.number)}>
          <rect className="uv-mv__hit" x={x(ch.number) - 40} y={top} width="80" height={height - top} />
          <line className="uv-mv__column" x1={x(ch.number)} y1={top} x2={x(ch.number)} y2={height - 52} />
          <text className="uv-mv__chnum" x={x(ch.number)} y={height - 34} textAnchor="middle">{ch.number}</text>
          {wrap(ch.title.replace(/^Chapter \d+:\s*/i, ''), 20, 2).map((line, i) => (
            <text key={line} className="uv-mv__chtitle" x={x(ch.number)} y={height - 19 + i * 13} textAnchor="middle">{line}</text>
          ))}
        </g>
      ))}

      {/* Themes, as bands along their thread. */}
      {layers.themes && movement.themes.map((t, i) => {
        const k = threadIndex.get(t.thread) ?? 0;
        const a = at(t.thread, t.from);
        const b = at(t.thread, t.to);
        const y = Math.min(a.y, b.y);
        return (
          <g key={`${t.name}-${i}`}>
            <rect className={`uv-mv__theme uv-mv__t${(k % 6) + 1}`} x={a.x - 8} y={y - 10 - (i % 2) * 3} width={Math.max(16, b.x - a.x + 16)} height="20" rx="10" />
            <title>{t.name}</title>
          </g>
        );
      })}

      {/* What is left open after the last chapter. */}
      {open && (
        <g>
          <path className="uv-mv__open" d={`M${x(n)} ${y0} C ${x(n) + 40} ${y0}, ${afterX - 40} ${y0 - 30}, ${afterX - 20} ${y0 - 30}`} />
          <text className="uv-mv__label" x={afterX - 14} y={y0 - 4} textAnchor="middle">Not shaped yet</text>
          <title>{movement.unshaped.map((u) => u.question).join(' ')}</title>
        </g>
      )}

      {/* Threads. */}
      {threads.map((t, k) => (
        <g key={t.name}>
          <path className={`uv-mv__thread uv-mv__s${(k % 6) + 1}${k === 0 ? ' uv-mv__thread--lead' : ''}`} d={pathOf(points[k])} />
          <text className={`uv-mv__name uv-mv__f${(k % 6) + 1}`} x={Math.max(8, points[k][0].x - 12)} y={points[k][0].y + 4} textAnchor="end">
            {t.name.replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/).slice(0, 2).join(' ')}
          </text>
          {points[k].map((p) => <circle key={p.c} className={`uv-mv__dot uv-mv__d${(k % 6) + 1}`} cx={p.x} cy={p.y} r="3" />)}
        </g>
      ))}

      {/* Where a character's arc breaks: a mark on their thread (its words are under the chart). */}
      {movement.arcs.filter((a) => layers.arcs.includes(a.thread) && a.breaks).map((a) => {
        const p = at(a.thread, a.breaks!.chapter);
        return (
          <g key={`arc-${a.thread}`}>
            <rect className={`uv-mv__break uv-mv__s${(p.k % 6) + 1}`} x={p.x - 6} y={p.y - 6} width="12" height="12" transform={`rotate(45 ${p.x} ${p.y})`} />
            <text className="uv-mv__arc" x={p.x + 12} y={p.y + 22}>breaks</text>
            <title>{`What breaks it: ${a.breaks!.text}`}</title>
          </g>
        );
      })}

      {/* Turning points, on their thread, each opening its chapter. */}
      {layers.turns && movement.turns.map((turn, i) => {
        const p = at(turn.thread, turn.chapter);
        // The first thread's turns are named above it, the others' below theirs; several in a chapter stack.
        const up = p.k === 0;
        const stacked = movement.turns.filter((o, j) => j < i && o.chapter === turn.chapter && ((threadIndex.get(o.thread) ?? 0) === 0) === up).length;
        const ly = up ? p.y - 22 - stacked * 26 : p.y + 24 + stacked * 26;
        return (
          <g key={`turn-${i}`} className="uv-mv__turn" role="button" tabIndex={0} aria-label={`Turn in chapter ${turn.chapter}: ${turn.label}. ${turn.note}`}
            onClick={() => onPick(turn.chapter)} onKeyDown={choose(turn.chapter)}>
            <circle className={`uv-mv__turnmark uv-mv__s${(p.k % 6) + 1}`} cx={p.x} cy={p.y} r="7" />
            {wrap(turn.label, 22, 2).map((line, j) => (
              <text key={line} className="uv-mv__turnlabel" x={p.x} y={(up ? ly - (wrap(turn.label, 22, 2).length - 1) * 12 : ly) + j * 12} textAnchor="middle">{line}</text>
            ))}
            <title>{turn.note}</title>
          </g>
        );
      })}

      {/* Continuity questions, at their chapter. */}
      {movement.flags.map((f, i) => {
        const before = movement.flags.filter((o, j) => j < i && o.chapter === f.chapter).length;
        return (
          <g key={`flag-${i}`}>
            <rect className="uv-mv__flag" x={x(f.chapter) - 7} y={height - 84 - before * 16} width="14" height="14" rx="3" />
            <text className="uv-mv__flagmark" x={x(f.chapter)} y={height - 73 - before * 16} textAnchor="middle">?</text>
            <title>{f.text}</title>
          </g>
        );
      })}
    </svg>
  );
}
