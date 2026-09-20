import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { editorialApi, type MediaAsset, type WorkPage } from '../api';
import { clamp, designFor, framesFor, IMAGE_SCALE, layoutFrames, LAYOUTS, MIN_TEXT_WIDTH, PAGE_FORMATS, pageRatio, PAPERS, type PageDesign, type PanelFrame, type TextPlacement } from '../pageDesign';
import PageCanvas from './PageCanvas';
import { transferredFiles } from '../panelImport';

export default function PageDesigner({ page, pictures, busy, onChanged, renderPanel, onDirty, onAddPanel, onImport,
  plated = false, paragraphs = 0, onPlace, openOn = null,
}: {
  /** A frame to open on, when the studio was sent here for it. */
  openOn?: string | null;
  page: WorkPage; pictures: (id: string) => MediaAsset[]; busy: boolean;
  onChanged: () => void; renderPanel: (id: string) => ReactNode;
  onImport: (id: string, files: File[]) => Promise<void>;
  onDirty: (dirty: boolean) => void; onAddPanel: () => void;
  /** A plate in prose rather than a page of a comic: it has a place to be read at. */
  plated?: boolean;
  /** How many passages the prose runs to, which is as far as a plate can be placed. */
  paragraphs?: number;
  onPlace?: (afterParagraph: number | null) => void;
}) {
  const [design, setDesign] = useState(() => designFor(page.design, { plated }));
  const [saved, setSaved] = useState(() => JSON.stringify(designFor(page.design, { plated })));
  const [past, setPast] = useState<PageDesign[]>([]);
  const [future, setFuture] = useState<PageDesign[]>([]);
  const [selected, setSelected] = useState<string | null>(openOn);
  const [tab, setTab] = useState<'page' | 'panel'>(openOn ? 'panel' : 'page');
  const [preview, setPreview] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  // Typed, not committed: a placement is a write of its own, so it is sent
  // when the field is left rather than on every keystroke.
  const [place, setPlace] = useState(page.afterParagraph == null ? '' : String(page.afterParagraph));
  useEffect(() => { setPlace(page.afterParagraph == null ? '' : String(page.afterParagraph)); }, [page.afterParagraph]);
  const canvas = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    startX: number; startY: number; id: string; resize: boolean; frame: PanelFrame; before: PageDesign;
    /** The pixels one whole turn of the gesture is measured against: the canvas
     *  for a frame, the panel itself for a word inside it. */
    width: number; height: number;
    /** Set when a caption, balloon or sound is being dragged rather than a frame. */
    textId?: string; at?: TextPlacement; limit?: { width: number; height: number }; el?: HTMLElement;
  } | null>(null);
  const dirty = JSON.stringify(design) !== saved;
  const frames = framesFor(page.panels, design);
  const panel = page.panels.find((p) => p.id === selected);
  const frame = panel ? frames[panel.id] : null;
  useEffect(() => { onDirty(dirty || saving); return () => onDirty(false); }, [dirty, saving, onDirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const change = (next: PageDesign) => {
    setPast((items) => [...items.slice(-49), design]); setFuture([]); setDesign(next); setMessage('');
  };
  const patch = (next: Partial<PageDesign>) => change({ ...design, ...next });
  const setFrame = (next: Partial<PanelFrame>) => {
    if (!selected || !frame) return;
    const updated = { ...frame, ...next };
    updated.width = clamp(updated.width, 2, 100 - updated.x);
    updated.height = clamp(updated.height, 2, 100 - updated.y);
    patch({ frames: { ...frames, [selected]: updated } });
  };
  const undo = () => {
    if (!past.length) return;
    setFuture((items) => [design, ...items]); setDesign(past[past.length - 1]); setPast(past.slice(0, -1));
  };
  const redo = () => {
    if (!future.length) return;
    setPast((items) => [...items, design]); setDesign(future[0]); setFuture(future.slice(1));
  };
  const save = async () => {
    setSaving(true); setMessage('');
    const snapshot = { ...design, frames: framesFor(page.panels, design) };
    try {
      await editorialApi.updateWorkPage(page.id, { design: snapshot });
      setDesign(snapshot); setSaved(JSON.stringify(snapshot)); setMessage('Layout saved.'); onChanged();
    } catch (e) { setMessage(`Could not save: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setSaving(false); }
  };
  const preset = async (id: PageDesign['preset'], count: number) => {
    if (page.panels.length) { patch({ preset: id, frames: {} }); return; }
    setSaving(true);
    try {
      for (let i = 0; i < count; i++) await editorialApi.addWorkPanel(page.id);
      change({ ...design, preset: id, frames: {} }); onChanged();
    } catch (e) { setMessage(`Could not create the layout: ${e instanceof Error ? e.message : String(e)}`); onChanged(); }
    finally { setSaving(false); }
  };
  const start = (e: PointerEvent<HTMLElement>, id: string, resize: boolean) => {
    if (saving || busy || e.button !== 0 || !canvas.current) return;
    e.preventDefault(); e.stopPropagation(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId);
    setSelected(id); setTab('panel');
    const rect = canvas.current.getBoundingClientRect();
    gesture.current = { startX: e.clientX, startY: e.clientY, id, resize, frame: frames[id], before: design, width: rect.width, height: rect.height };
  };
  /**
   * Where a word sits and how much room it takes, both as a share of its panel.
   *
   * Read from the page rather than from the design, because a word that has
   * never been dragged has no stored place: it is wherever the automatic
   * lettering put it, and a first drag has to start from there or the box
   * jumps to the corner before it moves.
   */
  const boxIn = (el: HTMLElement, id: string, textId: string) => {
    const frameEl = el.closest('.page-canvas__frame');
    if (!frameEl) return null;
    const panelRect = frameEl.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (!panelRect.width || !panelRect.height) return null;
    const measured = { width: box.width / panelRect.width * 100, height: box.height / panelRect.height * 100 };
    const stored = frames[id].text?.[textId];
    return {
      panel: panelRect,
      at: stored ?? { x: (box.left - panelRect.left) / panelRect.width * 100, y: (box.top - panelRect.top) / panelRect.height * 100 },
      // Widening starts from the width the box has on the page, whether that
      // was set here or is simply how far its longest line runs.
      width: stored?.width ?? measured.width,
      limit: measured,
    };
  };
  /** The frame with one word moved, leaving every other word where it was. */
  const withText = (f: PanelFrame, textId: string, at: TextPlacement): PanelFrame =>
    ({ ...f, text: { ...f.text, [textId]: at } });
  const placeText = (at: TextPlacement, limit: { width: number; height: number }, dx: number, dy: number) => ({
    ...at,
    x: clamp(at.x + dx, 0, Math.max(0, 100 - limit.width)),
    y: clamp(at.y + dy, 0, Math.max(0, 100 - limit.height)),
  });
  /** Widening never pushes the box past the panel's right edge. */
  const widenText = (at: TextPlacement, dx: number): TextPlacement =>
    ({ ...at, width: clamp((at.width ?? MIN_TEXT_WIDTH) + dx, MIN_TEXT_WIDTH, 100 - at.x) });
  const startText = (e: PointerEvent<HTMLElement>, id: string, textId: string, resize: boolean) => {
    if (saving || busy || e.button !== 0) return;
    // The width handle sits inside the box it sizes, so it is the box that has
    // to be measured, not the handle.
    const measured = boxIn(resize ? e.currentTarget.parentElement as HTMLElement : e.currentTarget, id, textId);
    if (!measured) return;
    // Stopped here, or the panel underneath takes the same drag and the frame
    // moves along with the word.
    e.preventDefault(); e.stopPropagation();
    e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId);
    setSelected(id); setTab('panel');
    gesture.current = { startX: e.clientX, startY: e.clientY, id, resize, frame: frames[id], before: design,
      width: measured.panel.width, height: measured.panel.height, textId,
      at: { ...measured.at, width: measured.width }, limit: measured.limit,
      el: resize ? e.currentTarget.parentElement as HTMLElement : e.currentTarget };
  };
  const move = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const dx = Math.round((e.clientX - g.startX) / g.width * 200) / 2;
    const dy = Math.round((e.clientY - g.startY) / g.height * 200) / 2;
    const f = g.frame;
    const next = g.textId
      ? withText(f, g.textId, g.resize ? widenText(g.at!, dx) : placeText(g.at!, g.limit!, dx, dy))
      : g.resize ? { ...f, width: clamp(f.width + dx, 2, 100 - f.x), height: clamp(f.height + dy, 2, 100 - f.y) }
        : { ...f, x: clamp(f.x + dx, 0, 100 - f.width), y: clamp(f.y + dy, 0, 100 - f.height) };
    setDesign({ ...g.before, frames: { ...framesFor(page.panels, g.before), [g.id]: next } });
  };
  const finish = (cancel = false) => {
    const g = gesture.current;
    if (!g) return;
    // A word is measured as it stood when the drag began, and a box that leaves
    // the automatic column can come to rest a little taller or wider than that.
    // So it is held inside its panel once more against the size it actually is.
    if (!cancel && g.textId && g.el) {
      const measured = boxIn(g.el, g.id, g.textId);
      const held = measured && placeText(measured.at, measured.limit, 0, 0);
      if (measured && held && (held.x !== measured.at.x || held.y !== measured.at.y)) {
        setDesign((d) => ({ ...d, frames: { ...framesFor(page.panels, d), [g.id]: withText(framesFor(page.panels, d)[g.id], g.textId!, held) } }));
      }
    }
    if (cancel) setDesign(g.before);
    else if (JSON.stringify(design) !== JSON.stringify(g.before)) {
      setPast((items) => [...items.slice(-49), g.before]); setFuture([]);
    }
    gesture.current = null;
  };
  const keyMove = (e: KeyboardEvent<HTMLElement>, id: string) => {
    if (saving || busy || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault(); setSelected(id); setTab('panel');
    const f = frames[id]; const step = e.shiftKey ? 5 : 0.5;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    const resize = e.currentTarget.classList.contains('page-canvas__resize');
    patch({ frames: { ...frames, [id]: resize
      ? { ...f, width: clamp(f.width + dx, 2, 100 - f.x), height: clamp(f.height + dy, 2, 100 - f.y) }
      : { ...f, x: clamp(f.x + dx, 0, 100 - f.width), y: clamp(f.y + dy, 0, 100 - f.height) } } });
  };
  const keyMoveText = (e: KeyboardEvent<HTMLElement>, id: string, textId: string, resize: boolean) => {
    if (saving || busy || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const measured = boxIn(resize ? e.currentTarget.parentElement as HTMLElement : e.currentTarget, id, textId);
    if (!measured) return;
    // Without this the panel under the word takes the same key and both move.
    e.preventDefault(); e.stopPropagation();
    setSelected(id); setTab('panel');
    const step = e.shiftKey ? 5 : 0.5;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    const at = { ...measured.at, width: measured.width };
    patch({ frames: { ...frames, [id]: withText(frames[id], textId,
      resize ? widenText(at, dx) : placeText(at, measured.limit, dx, dy)) } });
  };
  const commitPlace = () => {
    const typed = place.trim();
    const at = typed === '' ? null : clamp(Math.round(Number(typed)), 0, paragraphs);
    if (at !== null && !Number.isFinite(at)) { setPlace(page.afterParagraph == null ? '' : String(page.afterParagraph)); return; }
    if (at === (page.afterParagraph ?? null)) return;
    onPlace?.(at);
  };
  const select = (id: string) => { setSelected(id); setTab('panel'); };
  return <section className={`page-designer${preview ? ' is-preview' : ''}`} aria-label={`Design page ${page.pageNumber}`}
    onPaste={(e) => {
      if (preview || (e.target instanceof HTMLElement && (e.target.closest('input, textarea, [contenteditable="true"], dialog')))) return;
      const files = transferredFiles(e.clipboardData);
      if (!files.length) return;
      e.preventDefault();
      if (!selected) { setMessage('Select a panel before pasting an image.'); return; }
      if (!busy) void onImport(selected, files);
    }}>

    <div className="page-designer__toolbar">
      <div><strong>Page {String(page.pageNumber).padStart(2, '0')}</strong><span className="page-designer__quiet">{page.panels.length} panels</span></div>
      <div className="page-designer__tools">
        <button type="button" className="editorial-button" disabled={!past.length || saving} onClick={undo}>Undo</button>
        <button type="button" className="editorial-button" disabled={!future.length || saving} onClick={redo}>Redo</button>
        <select aria-label="Page zoom" className="editorial-field__input page-designer__zoom" value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
          <option value={75}>75%</option><option value={100}>Fit</option><option value={125}>125%</option><option value={150}>150%</option>
        </select>
        <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={preview} onClick={() => setPreview(!preview)}>{preview ? 'Back to editing' : 'Preview'}</button>
        <button type="button" className="editorial-button" disabled={!dirty || saving || busy} onClick={() => void save()}>{saving ? 'Saving…' : 'Save layout'}</button>
      </div>
    </div>
    <div className="page-designer__body">
      <div className="page-designer__stage" onPointerMove={move} onPointerUp={() => finish()} onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish()}>
        <div className="page-designer__canvas-wrap" style={{ width: zoom === 100 ? `min(100%, max(280px, calc((100dvh - 320px) * ${pageRatio(design, page.panels[0] ? pictures(page.panels[0].id)[0] : null)})))` : `${zoom * 5.6}px`, maxWidth: zoom <= 100 ? '100%' : undefined }}>
          <PageCanvas page={page} design={design} pictures={pictures} selected={selected} preview={preview}
            onImport={(id, files) => { select(id); if (!busy) void onImport(id, files); }}
            onSelect={select} onPointerDown={start} onKeyDown={keyMove}
            onTextPointerDown={startText} onTextKeyDown={keyMoveText} canvasRef={canvas} />
        </div>
        <p className="page-designer__hint">{preview ? 'Reading preview · Your page, without the editing guides.' : 'Select a panel · Drag to move · Drag a caption or balloon to place it, its corner to set how wide it runs · Drop or paste an image to add artwork'}</p>
        <p className="page-designer__save-state" role="status">{message || (dirty ? 'Unsaved layout changes' : 'Layout up to date')}</p>
      </div>
      {!preview && <aside className="page-designer__inspector" aria-label="Design controls">
        <div className="page-designer__tabs">
          <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={tab === 'page'} onClick={() => setTab('page')}>Page design</button>
          <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={tab === 'panel'} onClick={() => setTab('panel')}>Panel {panel?.panelNumber ?? ''}</button>
        </div>
        <fieldset className="page-designer__controls" disabled={saving || busy}>
          {tab === 'page' ? <>
            <div className="page-designer__section"><h2>Set the rhythm.</h2><p>A layout is a starting point. Shape every frame to fit the story.</p>
              <div className="page-designer__presets">{LAYOUTS.map((item) => <button type="button" key={item.id}
                className={`editorial-button editorial-button--secondary page-designer__preset${design.preset === item.id ? ' is-selected' : ''}`}
                aria-pressed={design.preset === item.id} title={item.detail} onClick={() => void preset(item.id, item.count)}>
                <span className="page-designer__diagram" aria-hidden="true">{layoutFrames(item.count, item.id).map((f, i) => <i key={i} style={{ left: `${f.x}%`, top: `${f.y}%`, width: `${f.width}%`, height: `${f.height}%` }} />)}</span>
                <strong>{item.name}</strong><small>{page.panels.length ? 'Fits your panels' : `${item.count} panels`}</small>
              </button>)}</div>
              <button type="button" className="editorial-link" onClick={() => { if (page.panels.length) patch({ frames: {} }); else void preset('grid', 1); }}>{page.panels.length ? 'Reset frame positions' : 'Start with a single splash panel'}</button>
            </div>
            {plated && <div className="page-designer__section"><h3>Where it falls</h3>
              <p>The prose runs to {paragraphs} {paragraphs === 1 ? 'passage' : 'passages'}. A plate is read where you place it, and the reader stops on it.</p>
              <label className="page-designer__field">After passage
                <input type="number" className="editorial-field__input" min={0} max={paragraphs} step={1}
                  value={place} placeholder="not placed"
                  onChange={(e) => setPlace(e.target.value)}
                  onBlur={commitPlace}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitPlace(); } }} />
              </label>
              <p className="page-designer__quiet">{page.afterParagraph == null
                ? 'Not placed. It is read at the end of the chapter until it is.'
                : page.afterParagraph === 0
                  ? 'It opens the chapter, before the first passage.'
                  : page.afterParagraph >= paragraphs
                    ? 'It closes the chapter, after the last passage.'
                    : `Between passage ${page.afterParagraph} and passage ${page.afterParagraph + 1}.`}</p>
            </div>}
            <div className="page-designer__section"><h3>Paper & spacing</h3>
              <label className="page-designer__field">Page format<select className="editorial-field__input" value={design.format} onChange={(e) => patch({ format: e.target.value as PageDesign['format'] })}>{Object.entries(PAGE_FORMATS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}</select></label>
              <label className="page-designer__field">Paper<select className="editorial-field__input" value={design.paper} onChange={(e) => patch({ paper: e.target.value as PageDesign['paper'] })}>{Object.entries(PAPERS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
              <Range label="Gutter" value={design.gutter} max={5} step={0.2} unit="%" onChange={(gutter) => patch({ gutter })} />
              <Range label="Page margin" value={design.margin} max={10} step={0.5} unit="%" onChange={(margin) => patch({ margin })} />
              <Range label="Frame border" value={design.border} max={5} step={0.5} unit="px" onChange={(border) => patch({ border })} />
              <label className="page-designer__check"><input type="checkbox" checked={design.showText} onChange={(e) => patch({ showText: e.target.checked })} />Show captions, dialogue & sound</label>
            </div>
            <div className="page-designer__section"><h3>The next moment</h3><p>New panels reflow the page so every frame has room.</p><button type="button" className="editorial-button editorial-button--secondary" onClick={onAddPanel}>+ Add panel</button></div>
          </> : panel && frame ? <>
            <div className="page-designer__section"><h3>Frame composition</h3><p>Arrow keys move a selected frame, and a caption or balloon once it has the focus. Hold Shift for larger steps.</p>
              <div className="page-designer__coordinates">{(['x', 'y', 'width', 'height'] as const).map((key) => <label key={key} className="page-designer__field">{({ x: 'Left', y: 'Top', width: 'Width', height: 'Height' })[key]} %<input type="number" className="editorial-field__input" min={key === 'width' || key === 'height' ? 2 : 0} max={100} step={0.5} value={Math.round(frame[key] * 10) / 10} onChange={(e) => {
                const n = e.target.valueAsNumber; if (!Number.isFinite(n)) return;
                setFrame({ [key]: clamp(n, key === 'width' || key === 'height' ? 2 : 0, key === 'x' ? 100 - frame.width : key === 'y' ? 100 - frame.height : 100) });
              }} /></label>)}</div>
              {Object.keys(frame.text ?? {}).length > 0 && <button type="button" className="editorial-link"
                onClick={() => setFrame({ text: undefined })}>Return the words to their default places</button>}
              {pictures(panel.id).length > 0 && <><Range label="Artwork horizontal position" value={frame.imageX} max={100} step={1} unit="%" onChange={(imageX) => setFrame({ imageX })} /><Range label="Artwork vertical position" value={frame.imageY} max={100} step={1} unit="%" onChange={(imageY) => setFrame({ imageY })} /><Range label="Artwork scale" value={frame.imageScale ?? IMAGE_SCALE.default} min={IMAGE_SCALE.min} max={IMAGE_SCALE.max} step={5} unit="%" onChange={(imageScale) => setFrame({ imageScale })} /></>}
            </div>
            <div className="page-designer__section"><h3>Story & artwork</h3><ul className="page-designer__panel-detail">{renderPanel(panel.id)}</ul></div>
          </> : <div className="page-designer__section"><h2>Every frame matters.</h2><p>Select a panel on the page to shape its frame, edit its words, or create its artwork.</p><button type="button" className="editorial-button editorial-button--secondary" onClick={onAddPanel}>+ Add panel</button></div>}
        </fieldset>
      </aside>}
    </div>
  </section>;
}
function Range({ label, value, min = 0, max, step, unit, onChange }: { label: string; value: number; min?: number; max: number; step: number; unit: string; onChange: (n: number) => void }) {
  return <label className="page-designer__range"><span>{label}<output>{value}{unit}</output></span><input aria-label={label} type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}
