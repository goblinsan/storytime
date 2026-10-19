import { useRef, type KeyboardEvent, type PointerEvent } from 'react';

/**
 * A handle between two parts of the universe's new view, dragged to resize
 * them (2026-10-19: "I don't like that I cant resize any of the panels").
 * While it is dragged the size is set straight on the page, so nothing else
 * redraws; it is kept when the drag ends. Arrow keys move it too (Shift for
 * bigger steps), Home and End go to the least and most, and a double click
 * puts it back as it was.
 */

interface Props {
  label: string;
  /** "columns" resizes widths with a bar running down; "rows" resizes heights with a bar running across. */
  between: 'columns' | 'rows';
  className: string;
  value: number;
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

export default function Splitter({ label, between, className, value, min, max, fromPointer, onShow, onKeep, onReset, reversed = false }: Props) {
  const dragging = useRef<number | null>(null);
  const clamp = (n: number) => Math.round(Math.min(max, Math.max(min, n)));
  const keys = between === 'columns' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowUp', 'ArrowDown'];
  const grow = reversed ? [keys[1], keys[0]] : keys;
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    const next = e.key === grow[0] ? value + step : e.key === grow[1] ? value - step : e.key === 'Home' ? min : e.key === 'End' ? max : null;
    if (next === null) return;
    e.preventDefault();
    onKeep(clamp(next));
  };
  return (
    <div role="separator" tabIndex={0} aria-label={label} aria-orientation={between === 'columns' ? 'vertical' : 'horizontal'}
      aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={max}
      className={`uv-splitter uv-splitter--${between} ${className}`}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); dragging.current = clamp(fromPointer(e)); }}
      onPointerMove={(e) => { if (dragging.current === null) return; dragging.current = clamp(fromPointer(e)); onShow(dragging.current); }}
      onPointerUp={(e) => { if (dragging.current === null) return; e.currentTarget.releasePointerCapture(e.pointerId); onKeep(dragging.current); dragging.current = null; }}
      onPointerCancel={() => { dragging.current = null; }}
      onDoubleClick={onReset} onKeyDown={key} />
  );
}
