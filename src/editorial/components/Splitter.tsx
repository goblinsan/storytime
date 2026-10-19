import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/**
 * A handle between two parts of the universe's new view, dragged to resize
 * them (2026-10-19: "I don't like that I cant resize any of the panels").
 * While it is dragged the size is set straight on the page, so nothing else
 * redraws; it is kept when the drag ends, and a click that does not move
 * keeps nothing. Arrow keys move it too (Shift for bigger steps), from the
 * size the part has on the page; Home and End go to the least and most, and
 * a double click puts it back as it was.
 */

interface Props {
  label: string;
  /** "columns" resizes widths with a bar running down; "rows" resizes heights with a bar running across. */
  between: 'columns' | 'rows';
  className: string;
  /** The size it is taken to have before it has been measured. */
  value: number;
  /** The size the part has on the page now. */
  measure: () => number;
  min: number;
  max: number;
  /** The size the pointer asks for, from where it is. */
  fromPointer: (e: PointerEvent<HTMLDivElement>) => number;
  /** Shows a size while dragging, without keeping it. */
  onShow: (size: number) => void;
  onKeep: (size: number) => void;
  onReset: () => void;
  /** The part grows the other way: the panel on the right grows as its handle moves left. */
  reversed?: boolean;
}

export default function Splitter({ label, between, className, value, measure, min, max, fromPointer, onShow, onKeep, onReset, reversed = false }: Props) {
  const dragging = useRef<{ from: number; size: number; moved: boolean } | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const clamp = (n: number) => Math.round(Math.min(max, Math.max(min, n)));
  const along = (e: PointerEvent<HTMLDivElement>) => (between === 'columns' ? e.clientX : e.clientY);
  const keys = between === 'columns' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowUp', 'ArrowDown'];
  const grow = reversed ? [keys[1], keys[0]] : keys;
  const keep = (size: number) => { setNow(size); onKeep(size); };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    const from = clamp(measure());
    const next = e.key === grow[0] ? from + step : e.key === grow[1] ? from - step : e.key === 'Home' ? min : e.key === 'End' ? max : null;
    if (next === null) return;
    e.preventDefault();
    keep(clamp(next));
  };
  return (
    <div role="separator" tabIndex={0} aria-label={label} aria-orientation={between === 'columns' ? 'vertical' : 'horizontal'}
      aria-valuenow={now ?? Math.round(Math.min(max, Math.max(min, value)))} aria-valuemin={min} aria-valuemax={max}
      title="Drag to resize. Double-click to put it back."
      className={`uv-splitter uv-splitter--${between} ${className}`}
      onFocus={() => setNow(clamp(measure()))}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); dragging.current = { from: along(e), size: clamp(measure()), moved: false }; }}
      onPointerMove={(e) => {
        const drag = dragging.current;
        if (!drag || (!drag.moved && Math.abs(along(e) - drag.from) < 3)) return;
        drag.moved = true;
        drag.size = clamp(fromPointer(e));
        onShow(drag.size);
      }}
      onPointerUp={(e) => {
        const drag = dragging.current;
        dragging.current = null;
        if (!drag) return;
        e.currentTarget.releasePointerCapture(e.pointerId);
        if (drag.moved) keep(drag.size);
      }}
      onPointerCancel={() => { dragging.current = null; }}
      onDoubleClick={() => { setNow(null); onReset(); }} onKeyDown={key} />
  );
}
