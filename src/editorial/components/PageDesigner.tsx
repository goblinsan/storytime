import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { editorialApi, type MediaAsset, type WorkPage } from '../api';
import { clamp, designFor, framesFor, layoutFrames, LAYOUTS, PAGE_FORMATS, type PageDesign, type PanelFrame } from '../pageDesign';
import PageCanvas from './PageCanvas';
import { transferredFiles } from '../panelImport';

export default function PageDesigner({ page, pictures, busy, onChanged, renderPanel, onDirty, onAddPanel, onImport }: {
  page: WorkPage; pictures: (id: string) => MediaAsset[]; busy: boolean;
  onChanged: () => void; renderPanel: (id: string) => ReactNode;
  onImport: (id: string, files: File[]) => Promise<void>;
  onDirty: (dirty: boolean) => void; onAddPanel: () => void;
}) {
  const [design, setDesign] = useState(() => designFor(page.design));
  const [saved, setSaved] = useState(() => JSON.stringify(designFor(page.design)));
  const [past, setPast] = useState<PageDesign[]>([]);
  const [future, setFuture] = useState<PageDesign[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<'page' | 'panel'>('page');
  const [preview, setPreview] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const canvas = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ startX: number; startY: number; id: string; resize: boolean; frame: PanelFrame; before: PageDesign; width: number; height: number } | null>(null);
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
  const move = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const dx = Math.round((e.clientX - g.startX) / g.width * 200) / 2;
    const dy = Math.round((e.clientY - g.startY) / g.height * 200) / 2;
    const f = g.frame;
    const next = g.resize ? { ...f, width: clamp(f.width + dx, 2, 100 - f.x), height: clamp(f.height + dy, 2, 100 - f.y) }
      : { ...f, x: clamp(f.x + dx, 0, 100 - f.width), y: clamp(f.y + dy, 0, 100 - f.height) };
    setDesign({ ...g.before, frames: { ...framesFor(page.panels, g.before), [g.id]: next } });
  };
  const finish = (cancel = false) => {
    const g = gesture.current;
    if (!g) return;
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
        <button type="button" className="editorial-button editorial-button--secondary" aria-pressed={preview} onClick={() => setPreview(!preview)}>{preview ? 'Back to editing' : 'Preview'}</button>
        <button type="button" className="editorial-button editorial-button--primary" disabled={!dirty || saving || busy} onClick={() => void save()}>{saving ? 'Saving…' : 'Save layout'}</button>
      </div>
    </div>
    <div className="page-designer__body">
      <div className="page-designer__stage" onPointerMove={move} onPointerUp={() => finish()} onPointerCancel={() => finish(true)} onLostPointerCapture={() => finish()}>
        <div className="page-designer__canvas-wrap" style={{ width: zoom === 100 ? `min(100%, max(280px, calc((100dvh - 320px) * ${PAGE_FORMATS[design.format].ratio})))` : `${zoom * 5.6}px`, maxWidth: zoom <= 100 ? '100%' : undefined }}>
          <PageCanvas page={page} design={design} pictures={pictures} selected={selected} preview={preview}
            onImport={(id, files) => { select(id); if (!busy) void onImport(id, files); }}
            onSelect={select} onPointerDown={start} onKeyDown={keyMove} canvasRef={canvas} />
        </div>
        <p className="page-designer__hint">{preview ? 'Reading preview · Your page, without the editing guides.' : 'Select a panel · Drag to move · Drop or paste an image to add artwork'}</p>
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
                className={`page-designer__preset${design.preset === item.id ? ' is-selected' : ''}`}
                aria-pressed={design.preset === item.id} title={item.detail} onClick={() => void preset(item.id, item.count)}>
                <span className="page-designer__diagram" aria-hidden="true">{layoutFrames(item.count, item.id).map((f, i) => <i key={i} style={{ left: `${f.x}%`, top: `${f.y}%`, width: `${f.width}%`, height: `${f.height}%` }} />)}</span>
                <strong>{item.name}</strong><small>{page.panels.length ? 'Fits your panels' : `${item.count} panels`}</small>
              </button>)}</div>
              <button type="button" className="editorial-link" onClick={() => { if (page.panels.length) patch({ frames: {} }); else void preset('grid', 1); }}>{page.panels.length ? 'Reset frame positions' : 'Start with a single splash panel'}</button>
            </div>
            <div className="page-designer__section"><h3>Paper & spacing</h3>
              <label className="page-designer__field">Page format<select className="editorial-field__input" value={design.format} onChange={(e) => patch({ format: e.target.value as PageDesign['format'] })}>{Object.entries(PAGE_FORMATS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}</select></label>
              <label className="page-designer__field">Paper<select className="editorial-field__input" value={design.paper} onChange={(e) => patch({ paper: e.target.value as PageDesign['paper'] })}><option value="ivory">Warm ivory</option><option value="white">Clean white</option><option value="black">Black ink</option></select></label>
              <Range label="Gutter" value={design.gutter} max={5} step={0.2} unit="%" onChange={(gutter) => patch({ gutter })} />
              <Range label="Page margin" value={design.margin} max={10} step={0.5} unit="%" onChange={(margin) => patch({ margin })} />
              <Range label="Frame border" value={design.border} max={5} step={0.5} unit="px" onChange={(border) => patch({ border })} />
              <label className="page-designer__check"><input type="checkbox" checked={design.showText} onChange={(e) => patch({ showText: e.target.checked })} />Show captions, dialogue & sound</label>
            </div>
            <div className="page-designer__section"><h3>The next moment</h3><p>New panels reflow the page so every frame has room.</p><button type="button" className="editorial-button editorial-button--secondary" onClick={onAddPanel}>+ Add panel</button></div>
          </> : panel && frame ? <>
            <div className="page-designer__section"><h3>Frame composition</h3><p>Arrow keys move a selected frame. Hold Shift for larger steps.</p>
              <div className="page-designer__coordinates">{(['x', 'y', 'width', 'height'] as const).map((key) => <label key={key} className="page-designer__field">{({ x: 'Left', y: 'Top', width: 'Width', height: 'Height' })[key]} %<input type="number" className="editorial-field__input" min={key === 'width' || key === 'height' ? 2 : 0} max={100} step={0.5} value={Math.round(frame[key] * 10) / 10} onChange={(e) => {
                const n = e.target.valueAsNumber; if (!Number.isFinite(n)) return;
                setFrame({ [key]: clamp(n, key === 'width' || key === 'height' ? 2 : 0, key === 'x' ? 100 - frame.width : key === 'y' ? 100 - frame.height : 100) });
              }} /></label>)}</div>
              {pictures(panel.id).length > 0 && <><Range label="Artwork horizontal position" value={frame.imageX} max={100} step={1} unit="%" onChange={(imageX) => setFrame({ imageX })} /><Range label="Artwork vertical position" value={frame.imageY} max={100} step={1} unit="%" onChange={(imageY) => setFrame({ imageY })} /></>}
            </div>
            <div className="page-designer__section"><h3>Story & artwork</h3><ul className="page-designer__panel-detail">{renderPanel(panel.id)}</ul></div>
          </> : <div className="page-designer__section"><h2>Every frame matters.</h2><p>Select a panel on the page to shape its frame, edit its words, or create its artwork.</p><button type="button" className="editorial-button editorial-button--secondary" onClick={onAddPanel}>+ Add panel</button></div>}
        </fieldset>
      </aside>}
    </div>
  </section>;
}
function Range({ label, value, max, step, unit, onChange }: { label: string; value: number; max: number; step: number; unit: string; onChange: (n: number) => void }) {
  return <label className="page-designer__range"><span>{label}<output>{value}{unit}</output></span><input aria-label={label} type="range" min={0} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}
