import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Movement, StoryStructure } from '../api';
import { shortName } from '../viewWords';

/**
 * A story's movement, drawn (docs/story-shaping-plan.md, step 3): its chapters
 * across, each main character's thread through the chapters they are in,
 * drawn in beside the first thread where they meet, and the turning points on
 * them, by name, in their thread's color: the first thread's above it, the
 * others' below the threads with a line up to their mark. Layers add the
 * story arc (the stakes across the top), a diamond where a character's arc
 * breaks, and themes as bands along their threads; their words are read in
 * the panel beside (FocusPanel, "On the chart"), so the drawing stays legible. What is left
 * open after the last chapter is dashed; continuity questions are marked at
 * their chapter.
 *
 * The structure the story follows (three-act, the hero's journey...) is a
 * layer too: under its name, each beat sits at the chapter that carries it,
 * stacked where a chapter carries several, and the beats no chapter carries
 * yet are named beside the count. It needs no thread: a story with chapters
 * and nothing drawn yet shows its chapters with the beats over them. Over the
 * beats run the acts of the story's own plan, each a span across the chapters
 * placed in it: the plan above, the pattern under it.
 *
 * With a length planned for the story, the chapters still to come are drawn
 * after the ones there are, as dashed columns with their numbers. A beat no
 * chapter carries yet is then drawn too, as an outline at the chapter it
 * usually falls in, written or still to come; and a beat carried earlier or
 * later than usual says so. With no length planned none of that is drawn:
 * a story still being written has beats ahead of it, and that is no fault.
 *
 * It is drawn at the width it has, in the app's own type, never shrunk to fit:
 * a story with many chapters scrolls sideways instead. Chapters are what the
 * keyboard moves between (arrow keys step along them); a turning point or a
 * continuity mark opens its chapter too, by pointer. A chosen chapter opens in
 * the panel beside, and a double click goes into it; a thread's name opens its
 * character beside.
 */

export interface Layers { turns: boolean; story: boolean; themes: boolean; arcs: string[]; structure: boolean; acts: boolean }
/** An act of the story's own plan, with the chapters placed in it by the number each has now. */
export interface PlannedAct { id: string; number: number; title: string; chapters: number[] }

interface Props {
  movement: Movement;
  chapters: Array<{ id: string; number: number; title: string }>;
  layers: Layers;
  /** The structure the story follows, with the chapter that carries each beat; drawn when its layer is on. */
  structure?: StoryStructure | null;
  /** The acts of the story's own plan; drawn over the chapters each holds when their layer is on. */
  acts?: PlannedAct[];
  /** What the plan is called, said over its acts so they are not read as the structure's own parts. */
  planTitle?: string;
  /** How many chapters the story is planned to have: the ones still to come are drawn after the ones there are. */
  planned?: number | null;
  picked: number | null;
  onPick: (chapter: number) => void;
  /** Goes into a chapter (a double click on it). */
  onOpenChapter?: (chapter: number) => void;
  /** Opens a thread's character beside the drawing (its name is a way in). */
  onOpenThread?: (character: string, name: string) => void;
}

const MIN_GAP = 88;
const NEAR = 26;
const APART = 40;

/** How wide text is in the chart's own font; estimated until the chart is on the page. */
function measurer(font: string | null) {
  const ctx = font ? document.createElement('canvas').getContext('2d') : null;
  return (text: string, weight: number) => {
    if (!ctx || !font) return text.length * 7.6;
    ctx.font = `${weight} ${font}`;
    return ctx.measureText(text).width;
  };
}
/** Words to at most `lines` lines no wider than `max`, the last cut short if it must be. */
function wrapTo(text: string, max: number, width: (t: string) => number, lines: number) {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && width(next) > max) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  if (out.length <= lines) return out;
  const kept = out.slice(0, lines);
  let last = `${kept[lines - 1]} ${out.slice(lines).join(' ')}`;
  while (last.length > 1 && width(`${last}…`) > max) last = last.slice(0, -1).trimEnd();
  kept[lines - 1] = `${last}…`;
  return kept;
}

export default function MovementChart({ movement, chapters, layers, structure = null, acts = [], planTitle = '', planned = null, picked, onPick, onOpenChapter, onOpenThread }: Props) {
  // The width the chart has, and the type it is drawn in, read from the page.
  const frame = useRef<HTMLDivElement>(null);
  const chapterMarks = useRef<Array<SVGGElement | null>>([]);
  const [room, setRoom] = useState<{ width: number; font: string; size: number } | null>(null);
  useEffect(() => {
    const el = frame.current;
    if (!el) return undefined;
    const seen = new ResizeObserver(([entry]) => {
      const style = getComputedStyle(el);
      setRoom({ width: Math.floor(entry.contentRect.width), font: `${style.fontSize} ${style.fontFamily}`, size: Number.parseFloat(style.fontSize) || 13 });
    });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const font = room?.font ?? null;
  const measure = useMemo(() => measurer(font), [font]);
  const bold = (t: string) => measure(t, 600);
  const plain = (t: string) => measure(t, 400);
  const size = room?.size ?? 13;
  const LINE = Math.round(size * 1.3);
  const cap = Math.round(size * 0.72);

  const n = chapters.length;
  // Every chapter the chart is drawn across: the ones there are, then any still to come of the length planned.
  const all = Math.max(n, planned ?? 0);
  const toCome = all - n;
  // What is left open after the last chapter is said beside it, unless chapters still to come are drawn there.
  const open = movement.unshaped.length > 0 && toCome === 0;
  // Room on the left for the threads' names, as wide as the longest.
  const LEFT = Math.max(64, Math.ceil(Math.max(0, ...movement.threads.map((t) => measure(shortName(t.name), 400))) * 1.12) + 24);
  const right = open ? Math.ceil(bold('Not shaped yet')) + 66 : 56;
  const W = Math.max(room?.width ?? 760, LEFT + right + Math.max(0, all - 1) * MIN_GAP);
  const span = W - LEFT - right;
  const x = (c: number) => (all <= 1 ? LEFT + span / 2 : LEFT + ((c - 1) * span) / (all - 1));
  const column = all > 1 ? span / (all - 1) : Math.min(span, 240);
  const labelMax = Math.max(72, Math.min(column - 14, 220));
  const inside = (cx: number, lines: string[], width: (t: string) => number) => {
    const half = Math.max(...lines.map(width)) / 2;
    return Math.min(W - 4 - half, Math.max(4 + half, cx));
  };

  const threads = movement.threads;
  const threadIndex = new Map(threads.map((t, k) => [t.name, k]));
  const kOf = (name: string) => threadIndex.get(name) ?? 0;
  const turns = layers.turns ? movement.turns : [];
  const wrapped = turns.map((turn) => wrapTo(turn.label, labelMax, bold, 3));

  // Room above the first thread for its turning points, stacked where a chapter has several.
  const ABOVE = 16;
  const aboveUsed = new Map<number, number>();
  turns.forEach((turn, i) => {
    if (kOf(turn.thread) === 0) aboveUsed.set(turn.chapter, (aboveUsed.get(turn.chapter) ?? 0) + wrapped[i].length * LINE + 4);
  });
  // The story arc is drawn only where there are stakes to draw: a story nothing has been drawn for has none.
  const storyArc = layers.story && movement.tension.length > 0;

  // The structure, as a band under the story arc: its name and how much of it is placed, then each chapter's
  // beats stacked at that chapter, in the structure's own order.
  // The acts of the story's own plan, each a span over the chapters placed in it; an act whose chapters are not
  // side by side is drawn as a span for each run of them.
  const reach = Math.max(18, Math.min(column / 2 - 6, 64));
  const runsOf = (layers.acts ? acts : []).flatMap((act) => {
    const held = [...new Set(act.chapters)].filter((c) => c >= 1 && c <= n).sort((a, b) => a - b);
    const runs: Array<[number, number]> = [];
    for (const c of held) {
      const last = runs[runs.length - 1];
      if (last && c === last[1] + 1) last[1] = c; else runs.push([c, c]);
    }
    return runs.map(([from, to]) => ({ act, from, to, x1: Math.max(4, x(from) - reach), x2: Math.min(W - 4, x(to) + reach), name: `Act ${act.number}${act.title ? ` · ${act.title}` : ''}` }));
  }).sort((a, b) => a.x1 - b.x1);
  // An act's name starts where its span starts and runs as far as the next span begins, so an act of one
  // chapter is still named in full where there is room beside it. The last, where it would be cut at the
  // drawing's edge, is set from its end instead when the whole name fits that way.
  const spans = runsOf.map((run, i) => {
    const room = Math.max(40, (runsOf[i + 1]?.x1 ?? W - 4) - run.x1 - 12);
    const label = wrapTo(run.name, room, bold, 1)[0] ?? '';
    const before = runsOf[i - 1];
    const fromEnd = label !== run.name && !runsOf[i + 1] && bold(run.name) <= W - 6 - ((before ? before.x1 + bold(before.name) : 4) + 12);
    return { ...run, label: fromEnd ? run.name : label, fromEnd };
  });
  const actsFrom = storyArc ? 96 : 6;
  // The acts are the plan's own, and are headed as such: the structure under them may have "acts" of its own.
  const ACTS = spans.length ? LINE * 2 + 18 : 0;
  const acted = new Set(spans.map((x) => x.act.id)).size;
  const planHead = `${planTitle ? `${planTitle} · ` : ''}${acted} ${acted === 1 ? 'act' : 'acts'}, each over its chapters`;

  const band = layers.structure ? structure : null;
  const bandFrom = actsFrom + ACTS;
  const HEAD = LINE + 12;
  const PILL = 6;
  const carried = band ? band.beats.filter((b) => b.chapter !== null && b.chapter >= 1 && b.chapter <= n) : [];
  // Each beat sits at the chapter that carries it. With a length planned, one that no chapter carries yet is
  // drawn too, as an outline at the first chapter it usually falls in, written or still to come.
  const drawn = (band ? band.beats : []).flatMap((beat) => {
    if (beat.chapter !== null && beat.chapter >= 1 && beat.chapter <= n) return [{ beat, at: beat.chapter, outline: false }];
    if (beat.chapter === null && beat.usual && beat.usual.from >= 1 && beat.usual.from <= all) return [{ beat, at: beat.usual.from, outline: true }];
    return [];
  });
  const tall = (lines: number) => lines * LINE + PILL;
  const stacked = new Map<number, number>();
  const pills = drawn.map(({ beat, at, outline }) => {
    // A beat's name is never cut short while it can be read on three lines: "Approach to the inmost cave".
    const lines = wrapTo(beat.name, Math.max(labelMax - 14, column - 18, 56), plain, 3);
    // Carried away from where it usually falls: said under its name, since a color alone says it to nobody who cannot see it.
    const flag = beat.timing === 'early' ? 'early' : beat.timing === 'late' ? 'late' : null;
    const wide = Math.max(...lines.map(plain), flag ? bold(flag) : 0) + 16;
    const from = stacked.get(at) ?? 0;
    const height = tall(lines.length + (flag ? 1 : 0));
    stacked.set(at, from + height + 4);
    return { beat, at, outline, lines, flag, wide, from, height, cx: Math.min(W - 4 - wide / 2, Math.max(4 + wide / 2, x(at))) };
  });
  const bandBody = stacked.size ? Math.max(...stacked.values()) : 0;
  const usualOf = (u: { from: number; to: number }) => (u.from === u.to ? `chapter ${u.from}` : `chapters ${u.from} to ${u.to}`);
  // The beats no chapter carries yet, named beside the count for as far as the width allows.
  const waiting = band ? band.beats.filter((b) => b.chapter === null).map((b) => b.name) : [];
  const counted = !band ? '' : carried.length === 0 ? `${band.name} · none of its ${band.beats.length} beats placed yet`
    : `${band.name} · ${carried.length} of ${band.beats.length} beats placed`;
  const named = (names: string[], room: number) => {
    let shown = '';
    for (let i = 0; i < names.length; i += 1) {
      const next = shown ? `${shown}, ${names[i]}` : names[i];
      const rest = names.length - i - 1;
      if (plain(`${next}${rest ? `, and ${rest} more` : ''}`) > room) return shown ? `${shown}, and ${names.length - i} more` : '';
      shown = next;
    }
    return shown;
  };
  const lead = ' · no chapter yet: ';
  const yet = band && carried.length > 0 && waiting.length > 0
    ? named(waiting, W - 28 - bold('STRUCTURE') - 12 - plain(counted) - plain(lead)) : '';

  // The chapters are numbered again at the head of the band when it holds a beat: the chart's own chapter names
  // are at its foot, which a short window may not reach, and a beat is read against its chapter.
  const NUMBERS = band && bandBody ? LINE : 0;
  const top = band ? bandFrom + HEAD : spans.length ? actsFrom + ACTS + 4 : storyArc ? 96 : 24;
  const beatsFrom = top + NUMBERS + 4;
  const y0 = top + (band && bandBody ? NUMBERS + bandBody + 10 : 0) + (aboveUsed.size ? ABOVE + Math.max(...aboveUsed.values()) : 12);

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

  // Turning points with where their labels go: the first thread's above it, stacked upward;
  // the others' below every thread in that chapter, stacked downward, with a line up to the mark.
  const above = new Map<number, number>();
  const below = new Map<number, number>();
  const placed = turns.map((turn, i) => {
    const p = at(turn.thread, turn.chapter);
    const lines = wrapped[i];
    const lx = inside(p.x, lines, bold);
    if (p.k === 0) {
      const used = above.get(turn.chapter) ?? 0;
      above.set(turn.chapter, used + lines.length * LINE + 4);
      const last = p.y - ABOVE - used;
      return { turn, p, lines, lx, first: last - (lines.length - 1) * LINE, leader: false };
    }
    const first = below.get(turn.chapter) ?? (low.get(turn.chapter) ?? y0) + 12 + cap;
    below.set(turn.chapter, first + lines.length * LINE + 6);
    return { turn, p, lines, lx, first, leader: true };
  });
  const lowest = Math.max(y0, ...points.flat().map((p) => p.y));
  const labelled = Math.max(0, ...[...below.values()].map((next) => next - 6 - LINE + Math.round(size * 0.3)));
  const flagRow = Math.max(lowest + 14, labelled + 10);
  const flag = Math.round(size + 2);
  const columnEnd = movement.flags.length ? flagRow + flag + 8 : flagRow;
  const titles = chapters.map((ch) => wrapTo(ch.title.replace(/^Chapter \d+:\s*/i, ''), Math.max(72, Math.min(column - 10, 200)), plain, 3));
  // What the chapters still to come are called, under their numbers.
  const comeLabel = n === 0 ? `${all} ${all === 1 ? 'chapter' : 'chapters'} planned, none written yet`
    : toCome === 1 ? 'still to come' : `${toCome} chapters still to come`;
  const height = columnEnd + LINE * (1 + Math.max(1, ...titles.map((t) => t.length))) + 12;

  // The stakes, as a line across the top: high stakes higher.
  const stakes = storyArc ? movement.tension.map((v, i) => ({ x: x(i + 1), y: 40 + (1 - v) * 44 })) : [];
  const step = (i: number) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(chapters[i].number); }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      chapterMarks.current[Math.min(n - 1, Math.max(0, i + (e.key === 'ArrowRight' ? 1 : -1)))]?.focus();
    }
  };
  const diamond = (cx: number, cy: number, side: number) => ({ x: cx - side / 2, y: cy - side / 2, width: side, height: side, transform: `rotate(45 ${cx} ${cy})` });
  const half = Math.min(column / 2, 70);

  return (
    <div ref={frame} className="uv-story__drawing">
      <svg className="uv-mv" width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="group"
        aria-label={`How it moves across its ${n} ${n === 1 ? 'chapter' : 'chapters'}${toCome ? `, with ${toCome} still to come of the ${all} planned` : ''}${movement.question ? `: ${movement.question}` : ''}`}>
        {storyArc && (
          <g>
            <text x="14" y="22"><tspan className="uv-mv__band">STORY ARC</tspan><tspan className="uv-mv__note" dx="8">the stakes, chapter by chapter</tspan></text>
            <path className="uv-mv__stakes" d={pathOf(stakes)} />
            {stakes.map((p, i) => <circle key={i} className="uv-mv__stake" cx={p.x} cy={p.y} r="2.5" />)}
          </g>
        )}

        {/* Chapters, placed where they happen; each can be chosen, and the arrow keys step along them. */}
        {chapters.map((ch, i) => (
          <g key={ch.id} ref={(el) => { chapterMarks.current[i] = el; }}
            className={picked === ch.number ? 'uv-mv__chapter uv-mv__chapter--picked' : 'uv-mv__chapter'}
            role="button" tabIndex={0} aria-pressed={picked === ch.number} aria-label={`Chapter ${ch.number}: ${titles[i].join(' ')}`}
            onClick={() => onPick(ch.number)} onDoubleClick={() => onOpenChapter?.(ch.number)} onKeyDown={step(i)}>
            <rect className="uv-mv__hit" x={x(ch.number) - half} y={top} width={half * 2} height={height - top} />
            <line className="uv-mv__column" x1={x(ch.number)} y1={top} x2={x(ch.number)} y2={columnEnd} />
            <text className="uv-mv__chnum" x={x(ch.number)} y={columnEnd + LINE} textAnchor="middle">{ch.number}</text>
            {titles[i].map((line, j) => (
              <text key={`${j}:${line}`} className="uv-mv__chtitle" x={inside(x(ch.number), titles[i], plain)} y={columnEnd + LINE * (2 + j)} textAnchor="middle">{line}</text>
            ))}
          </g>
        ))}

        {/* The chapters still to come of the length planned: a dashed column and a number each, and one line saying
            what they are. Nothing in them can be chosen: there is no chapter there yet. */}
        {toCome > 0 && (
          <g aria-hidden="true">
            {Array.from({ length: toCome }, (_, i) => n + 1 + i).map((c) => (
              <g key={c}>
                <line className="uv-mv__column uv-mv__column--tocome" x1={x(c)} y1={top} x2={x(c)} y2={columnEnd} />
                <text className="uv-mv__chnum uv-mv__chnum--tocome" x={x(c)} y={columnEnd + LINE} textAnchor="middle">{c}</text>
              </g>
            ))}
            {/* Under the chapters to come; where none is written it starts at the first, so it is read without scrolling. */}
            {n === 0
              ? <text className="uv-mv__chtitle uv-mv__chtitle--tocome" x="14" y={columnEnd + LINE * 2}>{comeLabel}</text>
              : <text className="uv-mv__chtitle uv-mv__chtitle--tocome" x={inside((x(n + 1) + x(all)) / 2, [comeLabel], plain)} y={columnEnd + LINE * 2} textAnchor="middle">{comeLabel}</text>}
          </g>
        )}

        {/* The acts of its own plan, each across the chapters placed in it. */}
        {spans.length > 0 && (
          <text x="14" y={actsFrom + LINE}><tspan className="uv-mv__band">PLAN</tspan><tspan className="uv-mv__note" dx="8">{planHead}</tspan></text>
        )}
        {spans.map(({ act, from, to, x1, x2, name, label, fromEnd }) => (
          <g key={`${act.id}:${from}`} className="uv-mv__act">
            {fromEnd
              ? <text className="uv-mv__actname" x={W - 6} y={actsFrom + LINE * 2} textAnchor="end">{label}</text>
              : <text className="uv-mv__actname" x={x1 + 1} y={actsFrom + LINE * 2}>{label}</text>}
            <path className="uv-mv__actspan" d={`M${x1} ${actsFrom + LINE * 2 + 11} V ${actsFrom + LINE * 2 + 6} H ${x2} V ${actsFrom + LINE * 2 + 11}`} />
            <title>{`${name}: ${from === to ? `chapter ${from}` : `chapters ${from} to ${to}`}`}</title>
          </g>
        ))}

        {/* The structure it follows: its name and how much of it is placed, then each beat at the chapter that
            carries it. A beat opens its chapter, as a turning point does. */}
        {band && (
          <g>
            <text x="14" y={bandFrom + LINE}>
              <tspan className="uv-mv__band">STRUCTURE</tspan>
              <tspan className="uv-mv__note" dx="8">{counted}{yet ? `${lead}${yet}` : ''}</tspan>
            </text>
            {NUMBERS > 0 && Array.from({ length: all }, (_, i) => i + 1).map((c) => (
              <text key={c} className={c > n ? 'uv-mv__beatchapter uv-mv__beatchapter--tocome' : 'uv-mv__beatchapter'} x={x(c)} y={top + NUMBERS - Math.round((LINE - cap) / 2)} textAnchor="middle" aria-hidden="true">{c}</text>
            ))}
            {pills.map(({ beat, at, outline, lines, flag, wide, from, height, cx }) => {
              const line = (j: number) => beatsFrom + from + PILL / 2 + cap + j * LINE + Math.round((LINE - cap) / 2) - 1;
              const usually = beat.usual && planned ? ` It usually falls in ${usualOf(beat.usual)} of ${planned}.` : '';
              return (
                // One at a chapter there is opens that chapter, as a turning point does; one at a chapter still to come has nothing to open.
                <g key={beat.key} className={`uv-mv__beat${outline ? ' uv-mv__beat--outline' : ''}${flag ? ' uv-mv__beat--off' : ''}${at > n ? ' uv-mv__beat--tocome' : ''}`}
                  onClick={at <= n ? () => onPick(at) : undefined} onDoubleClick={at <= n ? () => onOpenChapter?.(at) : undefined}>
                  <rect className="uv-mv__beatmark" x={cx - wide / 2} y={beatsFrom + from} width={wide} height={height} rx="4" />
                  {lines.map((text, j) => (
                    <text key={`${j}:${text}`} className="uv-mv__beatname" x={cx} y={line(j)} textAnchor="middle">{text}</text>
                  ))}
                  {flag && <text className="uv-mv__beatflag" x={cx} y={line(lines.length)} textAnchor="middle">{flag}</text>}
                  <title>{outline
                    ? `${beat.name}: ${beat.what} No chapter carries it yet.${usually}`
                    : `${beat.name}: ${beat.what}${beat.how ? ` Here: ${beat.how}` : ''}${flag ? ` Carried ${flag === 'early' ? 'earlier' : 'later'} than usual.${usually}` : ''}`}</title>
                </g>
              );
            })}
          </g>
        )}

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
            <path className="uv-mv__open" d={`M${x(n) + 10} ${y0} H ${x(n) + 46}`} />
            <text className="uv-mv__label" x={x(n) + 54} y={y0 + Math.round(cap / 2)}>Not shaped yet</text>
            <title>{movement.unshaped.map((u) => u.question).join(' ')}</title>
          </g>
        )}

        {/* Lines from the turning points named below the threads up to their marks. */}
        {placed.filter((l) => l.leader).map(({ p, lx, first }, i) => (
          <line key={`lead-${i}`} className={`uv-mv__leader uv-mv__s${(p.k % 6) + 1}`} x1={p.x} y1={p.y + 9} x2={lx} y2={first - cap - 3} />
        ))}

        {/* Threads. */}
        {threads.map((t, k) => (
          <g key={t.name}>
            <path className={`uv-mv__thread uv-mv__s${(k % 6) + 1}${k === 0 ? ' uv-mv__thread--lead' : ''}`} d={pathOf(points[k])} />
            {t.character && onOpenThread ? (
              <g className="uv-mv__who" role="button" tabIndex={0} aria-label={`Open ${t.name} beside`}
                onClick={() => onOpenThread(t.character!, t.name)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenThread(t.character!, t.name); } }}>
                <text className={`uv-mv__name uv-mv__f${(k % 6) + 1}`} x={Math.max(8, points[k][0].x - 12)} y={points[k][0].y + Math.round(cap / 2)} textAnchor="end">{shortName(t.name)}</text>
              </g>
            ) : (
              <text className={`uv-mv__name uv-mv__f${(k % 6) + 1}`} x={Math.max(8, points[k][0].x - 12)} y={points[k][0].y + Math.round(cap / 2)} textAnchor="end">{shortName(t.name)}</text>
            )}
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
            <g key={`turn-${i}`} className="uv-mv__turn" onClick={() => onPick(turn.chapter)} onDoubleClick={() => onOpenChapter?.(turn.chapter)}>
              {broken
                ? <rect className={`uv-mv__turnmark uv-mv__s${tint}`} {...diamond(p.x, p.y, 13)} />
                : <circle className={`uv-mv__turnmark uv-mv__s${tint}`} cx={p.x} cy={p.y} r="7" />}
              {lines.map((line, j) => (
                <text key={`${j}:${line}`} className={`uv-mv__turnlabel uv-mv__f${tint}`} x={lx} y={first + j * LINE} textAnchor="middle">{line}</text>
              ))}
              <title>{said}</title>
            </g>
          );
        })}

        {/* Continuity questions, at their chapter, side by side; each opens it. */}
        {movement.flags.map((f, i) => {
          const same = movement.flags.filter((o) => o.chapter === f.chapter);
          const fx = x(f.chapter) + (same.indexOf(f) - (same.length - 1) / 2) * (flag + 5);
          return (
            <g key={`flag-${i}`} className="uv-mv__flagged" onClick={() => onPick(f.chapter)}>
              <rect className="uv-mv__flag" x={fx - flag / 2} y={flagRow} width={flag} height={flag} rx="3" />
              <text className="uv-mv__flagmark" x={fx} y={flagRow + flag / 2 + Math.round(cap / 2)} textAnchor="middle">?</text>
              <title>{f.text}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
