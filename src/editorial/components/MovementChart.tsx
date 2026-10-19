import type { KeyboardEvent } from 'react';
import type { Movement } from '../api';

/**
 * A story's movement, drawn (docs/story-shaping-plan.md, step 3): its chapters
 * across, each main character's thread through the chapters they are in,
 * drawn in beside the first thread where they meet, and the turning points on
 * them, by name, in their thread's color: the first thread's above it, the
 * others' below the threads. Layers add the stakes across the top (the story
 * arc), a diamond where a character's arc breaks, and themes as bands along
 * their threads; their words are written under the chart (StoryMovement), so
 * the drawing stays legible. What is left open after the last chapter is
 * dashed; continuity questions are marked at their chapter. A chapter or a
 * turning point can be chosen, and opens in the panel beside.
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
const NEAR = 26;
const APART = 40;
const LINE = 12;
/** About how wide a character of chart text is, to keep labels inside the drawing. */
const CHAR = 6.2;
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
/** Where lines of text centered near x stay inside the drawing. */
const inside = (x: number, lines: string[]) => {
  const half = (Math.max(...lines.map((l) => l.length)) * CHAR) / 2;
  return Math.min(W - 4 - half, Math.max(4 + half, x));
};
const shortName = (name: string) => name.replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/).slice(0, 2).join(' ');

export default function MovementChart({ movement, chapters, layers, picked, onPick }: Props) {
  const n = chapters.length;
  const open = movement.unshaped.length > 0;
  const right = open ? 150 : 72;
  const x = (c: number) => (n === 1 ? LEFT + (W - LEFT - right) / 2 : LEFT + ((c - 1) * (W - LEFT - right)) / (n - 1));
  const threads = movement.threads;
  const threadIndex = new Map(threads.map((t, k) => [t.name, k]));
  const kOf = (name: string) => threadIndex.get(name) ?? 0;
  const turns = layers.turns ? movement.turns : [];

  // Room above the first thread for its turning points, stacked where a chapter has several.
  const mostAbove = Math.max(0, ...chapters.map((ch) => turns.filter((t) => t.chapter === ch.number && kOf(t.thread) === 0).length));
  const top = layers.story ? 104 : 30;
  const y0 = top + (mostAbove ? 50 + (mostAbove - 1) * 26 : 24);

  // A thread that meets the first one is drawn in beside it where they meet, always in the same
  // place, so it never swaps with another; where it is apart it keeps its own lane, below them.
  const meets = (c: number, a: string, b: string) => movement.meetings.some((m) => m.chapter === c && m.threads.includes(a) && m.threads.includes(b));
  const joins = threads.map((t, k) => k > 0 && t.chapters.some((c) => meets(c, threads[0].name, t.name)));
  const slot = threads.map((_, k) => joins.slice(0, k + 1).filter(Boolean).length);
  const deepest = Math.max(0, ...slot) * NEAR;
  const yOf = (k: number, c: number) => {
    if (k === 0) return y0;
    if (meets(c, threads[0].name, threads[k].name)) return y0 + slot[k] * NEAR;
    return y0 + deepest + APART * k;
  };
  const points = threads.map((t, k) => t.chapters.map((c) => ({ c, x: x(c), y: yOf(k, c) })));
  const pathOf = (ps: Array<{ x: number; y: number }>) => ps.map((p, i) => {
    if (i === 0) return `M${p.x} ${p.y}`;
    const q = ps[i - 1];
    const mid = (q.x + p.x) / 2;
    return `C ${mid} ${q.y}, ${mid} ${p.y}, ${p.x} ${p.y}`;
  }).join(' ');
  const at = (name: string, c: number) => {
    const k = kOf(name);
    return { x: x(c), y: yOf(k, c), k };
  };

  // Where an arc breaks, for the arcs switched on.
  const breaks = movement.arcs.filter((a) => layers.arcs.includes(a.thread) && a.breaks);
  const breakAt = (thread: string, c: number) => breaks.find((a) => a.thread === thread && a.breaks!.chapter === c) ?? null;

  // Turning points with where their labels go: the first thread's above it, stacked upward;
  // the others' below every thread in that chapter, stacked downward, in their own color.
  // How low the threads run at each chapter: their points there, and any line passing it between two of its chapters.
  const low = new Map(chapters.map((ch) => {
    const ys = points.flatMap((ps) => {
      const here = ps.find((p) => p.c === ch.number);
      if (here) return [here.y];
      const before = ps.filter((p) => p.c < ch.number).pop();
      const after = ps.find((p) => p.c > ch.number);
      return before && after ? [Math.max(before.y, after.y)] : [];
    });
    return [ch.number, Math.max(y0, ...ys)];
  }));
  const above = new Map<number, number>();
  const below = new Map<number, number>();
  const placed = turns.map((turn) => {
    const p = at(turn.thread, turn.chapter);
    const lines = wrap(turn.label, 22, 2);
    const lx = inside(p.x, lines);
    if (p.k === 0) {
      const stacked = above.get(turn.chapter) ?? 0;
      above.set(turn.chapter, stacked + 1);
      const last = p.y - 22 - stacked * 26;
      return { turn, p, lines, lx, first: last - (lines.length - 1) * LINE };
    }
    const from = below.get(turn.chapter) ?? (low.get(turn.chapter) ?? y0) + 24;
    below.set(turn.chapter, from + lines.length * LINE + 8);
    return { turn, p, lines, lx, first: from };
  });
  const lowest = Math.max(y0, ...points.flat().map((p) => p.y));
  const labelled = Math.max(0, ...[...below.values()].map((v) => v - 8 - LINE + 4));
  const flagRow = Math.max(lowest + 14, labelled + 10);
  const columnEnd = movement.flags.length ? flagRow + 22 : flagRow;
  const height = columnEnd + 54;

  // The stakes, as a line across the top: high stakes higher.
  const stakes = movement.tension.map((v, i) => ({ x: x(i + 1), y: 46 + (1 - v) * 48 }));
  const choose = (c: number) => (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(c); } };
  const diamond = (cx: number, cy: number, size: number) => ({ x: cx - size / 2, y: cy - size / 2, width: size, height: size, transform: `rotate(45 ${cx} ${cy})` });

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
      {chapters.map((ch) => {
        const named = ch.title.replace(/^Chapter \d+:\s*/i, '');
        const title = wrap(named, 20, 2);
        const tx = inside(x(ch.number), title);
        return (
          <g key={ch.id} className={picked === ch.number ? 'uv-mv__chapter uv-mv__chapter--picked' : 'uv-mv__chapter'}
            role="button" tabIndex={0} aria-pressed={picked === ch.number} aria-label={`Chapter ${ch.number}: ${named}`}
            onClick={() => onPick(ch.number)} onKeyDown={choose(ch.number)}>
            <rect className="uv-mv__hit" x={x(ch.number) - 40} y={top} width="80" height={height - top} />
            <line className="uv-mv__column" x1={x(ch.number)} y1={top} x2={x(ch.number)} y2={columnEnd} />
            <text className="uv-mv__chnum" x={x(ch.number)} y={columnEnd + 18} textAnchor="middle">{ch.number}</text>
            {title.map((line, i) => (
              <text key={line} className="uv-mv__chtitle" x={tx} y={columnEnd + 33 + i * 13} textAnchor="middle">{line}</text>
            ))}
          </g>
        );
      })}

      {/* Themes, as bands along their thread. */}
      {layers.themes && movement.themes.map((t, i) => {
        const a = at(t.thread, t.from);
        const b = at(t.thread, t.to);
        const y = Math.min(a.y, b.y);
        return (
          <g key={`${t.name}-${i}`}>
            <rect className={`uv-mv__theme uv-mv__t${(a.k % 6) + 1}`} x={a.x - 8} y={y - 10 - (i % 2) * 3} width={Math.max(16, b.x - a.x + 16)} height="20" rx="10" />
            <title>{t.name}</title>
          </g>
        );
      })}

      {/* What is left open after the last chapter. */}
      {open && (
        <g>
          <path className="uv-mv__open" d={`M${x(n) + 10} ${y0} H ${x(n) + 44}`} />
          <text className="uv-mv__label" x={x(n) + 52} y={y0 + 4}>Not shaped yet</text>
          <title>{movement.unshaped.map((u) => u.question).join(' ')}</title>
        </g>
      )}

      {/* Threads. */}
      {threads.map((t, k) => (
        <g key={t.name}>
          <path className={`uv-mv__thread uv-mv__s${(k % 6) + 1}${k === 0 ? ' uv-mv__thread--lead' : ''}`} d={pathOf(points[k])} />
          <text className={`uv-mv__name uv-mv__f${(k % 6) + 1}`} x={Math.max(8, points[k][0].x - 12)} y={points[k][0].y + 4} textAnchor="end">{shortName(t.name)}</text>
          {points[k].map((p) => <circle key={p.c} className={`uv-mv__dot uv-mv__d${(k % 6) + 1}`} cx={p.x} cy={p.y} r="3" />)}
        </g>
      ))}

      {/* Where an arc breaks with no turning point drawn there: a diamond on the thread (its words are under the chart). */}
      {breaks.filter((a) => !turns.some((t) => t.thread === a.thread && t.chapter === a.breaks!.chapter)).map((a) => {
        const p = at(a.thread, a.breaks!.chapter);
        return (
          <g key={`arc-${a.thread}`}>
            <rect className={`uv-mv__break uv-mv__s${(p.k % 6) + 1}`} {...diamond(p.x, p.y, 12)} />
            <title>{`${shortName(a.thread)}'s arc breaks here: ${a.breaks!.text}`}</title>
          </g>
        );
      })}

      {/* Turning points, on their thread, each opening its chapter; one where an arc breaks is a diamond. */}
      {placed.map(({ turn, p, lines, lx, first }, i) => {
        const broken = breakAt(turn.thread, turn.chapter);
        const tint = (p.k % 6) + 1;
        const said = broken ? `${turn.note} ${shortName(turn.thread)}'s arc breaks here: ${broken.breaks!.text}` : turn.note;
        return (
          <g key={`turn-${i}`} className="uv-mv__turn" role="button" tabIndex={0} aria-label={`Turn in chapter ${turn.chapter}: ${turn.label}. ${said}`}
            onClick={() => onPick(turn.chapter)} onKeyDown={choose(turn.chapter)}>
            {broken
              ? <rect className={`uv-mv__turnmark uv-mv__s${tint}`} {...diamond(p.x, p.y, 13)} />
              : <circle className={`uv-mv__turnmark uv-mv__s${tint}`} cx={p.x} cy={p.y} r="7" />}
            {lines.map((line, j) => (
              <text key={line} className={`uv-mv__turnlabel uv-mv__f${tint}`} x={lx} y={first + j * LINE} textAnchor="middle">{line}</text>
            ))}
            <title>{said}</title>
          </g>
        );
      })}

      {/* Continuity questions, at their chapter, side by side. */}
      {movement.flags.map((f, i) => {
        const same = movement.flags.filter((o) => o.chapter === f.chapter);
        const fx = x(f.chapter) + (same.indexOf(f) - (same.length - 1) / 2) * 18;
        return (
          <g key={`flag-${i}`}>
            <rect className="uv-mv__flag" x={fx - 7} y={flagRow} width="14" height="14" rx="3" />
            <text className="uv-mv__flagmark" x={fx} y={flagRow + 11} textAnchor="middle">?</text>
            <title>{f.text}</title>
          </g>
        );
      })}
    </svg>
  );
}
