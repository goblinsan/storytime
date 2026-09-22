import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { editorialApi, type MediaAsset, type WorkPage } from '../api';
import {
  clamp, DEFAULT_TEXT_STYLE, designFor, FONT_CHOICES, frameForPicture, framesFor, IMAGE_SCALE, layoutFrames, LAYOUTS, MIN_TEXT_WIDTH, newTextBox,
  PAGE_FORMATS, PAGE_WIDTHS, pageToPicture, backdropSide, backdropFrame, type BackdropSide, pageRatio, PAPERS, SPREAD_LAYOUTS, PAGE_LAYOUTS, WORDS_PLACES, isSpreadPreset, isPagePreset, type WordsPlace, type PageDesign, type PanelFrame, type TextBox, type TextPlacement, type TextStyle, excerpt } from '../pageDesign';
import { ensureFont } from '../fonts';
import { mediaUrl } from '../mediaUrl';
import PageCanvas from './PageCanvas';
import { transferredFiles } from '../panelImport';

export default function PageDesigner({ page, pictures, busy, onChanged, renderPanel, onDirty, onAddPanel, onImport,
  plated = false, book = false, paragraphs = 0, onPlace, openOn = null, universeId = '', onShapeAll, prose = [],
}: {
  /** The work's own passages, for a box of words to take instead of being typed. */
  prose?: string[];
  /** Give every page of the work this shape, not only this one. */
  onShapeAll?: (shape: Pick<PageDesign, 'format' | 'size'>) => Promise<void>;
  /** The universe, for keeping a picture that stands in for a first letter. */
  universeId?: string;
  /** A frame to open on, when the studio was sent here for it. */
  openOn?: string | null;
  /** A storybook: its pages are spreads, and carry boxes of words of their own. */
  book?: boolean;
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
  const [design, setDesign] = useState(() => designFor(page.design, { plated, book }));
  const [saved, setSaved] = useState(() => JSON.stringify(designFor(page.design, { plated, book })));
  const [past, setPast] = useState<PageDesign[]>([]);
  const [future, setFuture] = useState<PageDesign[]>([]);
  const [selected, setSelected] = useState<string | null>(openOn);
  const [selectedText, setSelectedText] = useState<string | null>(null);
  const [tab, setTab] = useState<'page' | 'panel' | 'text'>(openOn ? 'panel' : 'page');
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
    /** Set when a storybook's box of words is being dragged or sized. */
    boxId?: string; box?: TextBox; boxHeight?: number;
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
  /**
   * A storybook never crops a picture: a frame with a picture in it takes the
   * picture's own shape, whatever it is asked to be. Its width is what is
   * placed and sized; its height follows the picture. So dragging a corner
   * scales the picture, and nothing of it is ever cut off.
   */
  // The frame the page is shaped by: the first that is not the page's backdrop.
  const firstPanel = page.panels.find((p) => !frames[p.id]?.background);
  const whole = (id: string, f: PanelFrame, d: PageDesign = design): PanelFrame => {
    if (!book || f.background) return f;
    const art = pictures(id)[0];
    if (!art?.width || !art?.height) return f;
    const r = pageRatio(d, firstPanel ? pictures(firstPanel.id)[0] ?? null : null);
    return { ...frameForPicture(f, r, art), fit: 'contain' };
  };
  const setFrame = (next: Partial<PanelFrame>) => {
    if (!selected || !frame) return;
    const updated = { ...frame, ...next };
    updated.width = clamp(updated.width, 2, 100 - updated.x);
    updated.height = clamp(updated.height, 2, 100 - updated.y);
    patch({ frames: { ...frames, [selected]: whole(selected, updated) } });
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
  /**
   * A layout chosen: the frames take its places (kept if there already are
   * frames; made if there are none), and a spread that puts the words on one
   * page gets a box of words there when it has none yet.
   */
  // The words a new box carries: the part's own, the first time a box is put
  // on the page; a further box starts near enough empty to be written in.
  const wordsForBox = () => (prose.length && !(design.texts ?? []).length ? prose.join('\n\n') : (design.texts ?? []).length ? 'Words…' : 'Once upon a time…');
  const preset = async (id: PageDesign['preset'], count: number, words?: WordsPlace) => {
    const texts = words && !(design.texts ?? []).length ? [newTextBox(words, wordsForBox())] : design.texts;
    // A spread's layout wants the spread's shape; a single page's layout wants
    // one page, unless the page already has a single-page shape of its own.
    const format = isSpreadPreset(id) ? 'spread' : isPagePreset(id) && design.format === 'spread' ? 'page' : design.format;
    // A layout that gives the picture a whole page, or the whole spread, sizes
    // the page to the picture when there is one: the picture fills its page
    // from the top edge to the bottom, and nothing is bare above or below.
    const first = firstPanel;
    const art = first ? pictures(first.id)[0] : undefined;
    const share: { width: number; side: 'left' | 'right' | 'center' } | null = id === 'spread-left' ? { width: 50, side: 'left' }
      : id === 'spread-right' ? { width: 50, side: 'right' }
        : id === 'spread-full' || id === 'page-full' || id === 'page-picture' ? { width: 100, side: 'left' } : null;
    const fitted = first && art?.width && art?.height && share ? pageToPicture({ ...design, format }, first.id, art, share) : null;
    // Any other layout: its places, each taking its picture's shape.
    const slots = layoutFrames(page.panels.length, id);
    const shaped = fitted ?? { frames: book && page.panels.some((p) => pictures(p.id)[0]?.width) ? Object.fromEntries(page.panels.map((p, i) => [p.id, whole(p.id, slots[i], { ...design, format, size: undefined })])) : {}, size: undefined };
    if (page.panels.length) { patch({ preset: id, format, ...shaped, texts }); return; }
    setSaving(true);
    try {
      for (let i = 0; i < count; i++) await editorialApi.addWorkPanel(page.id);
      change({ ...design, preset: id, format, ...shaped, texts }); onChanged();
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
    if (g.boxId) {
      const moved = movedBox(g, dx, dy);
      setDesign({ ...g.before, texts: (g.before.texts ?? []).map((t) => (t.id === g.boxId ? moved : t)) });
      return;
    }
    const f = g.frame;
    const next = g.textId
      ? withText(f, g.textId, g.resize ? widenText(g.at!, dx) : placeText(g.at!, g.limit!, dx, dy))
      : g.resize ? whole(g.id, { ...f, width: clamp(f.width + dx, 2, 100 - f.x), height: clamp(f.height + dy, 2, 100 - f.y) }, g.before)
        : whole(g.id, { ...f, x: clamp(f.x + dx, 0, 100 - f.width), y: clamp(f.y + dy, 0, 100 - f.height) }, g.before);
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
  const select = (id: string) => { setSelected(id); setSelectedText(null); setTab('panel'); };

  /**
   * The words of a storybook: boxes on the page, each its own thing to
   * choose, move, size and dress. They live in the design, so undo, redo and
   * Save layout treat them like the frames.
   */
  const texts = design.texts ?? [];
  const textBox = texts.find((t) => t.id === selectedText) ?? null;
  const setTexts = (next: TextBox[]) => patch({ texts: next });
  const setBox = (next: Partial<TextBox>) => {
    if (!textBox) return;
    const updated = { ...textBox, ...next };
    updated.width = clamp(updated.width, 5, 100 - updated.x);
    if (updated.height !== undefined) updated.height = clamp(updated.height, 2, 100 - updated.y);
    setTexts(texts.map((t) => (t.id === textBox.id ? updated : t)));
  };
  const setStyle = (next: Partial<TextStyle>) => { if (textBox) setBox({ style: { ...textBox.style, ...next } }); };
  const style: Required<Pick<TextStyle, 'font' | 'size' | 'color' | 'align' | 'weight' | 'italic' | 'lineHeight'>> & TextStyle = { ...DEFAULT_TEXT_STYLE, ...(textBox?.style ?? {}) } as never;
  const cap = { ...DEFAULT_TEXT_STYLE.dropCap!, ...(style.dropCap ?? {}) };
  const frameOf = { ...DEFAULT_TEXT_STYLE.box!, ...(style.box ?? {}) };
  const effect = { ...DEFAULT_TEXT_STYLE.effect!, ...(style.effect ?? {}) };
  const selectText = (id: string) => { setSelectedText(id); setSelected(null); setTab('text'); };
  const addText = () => {
    // Where the page's layout puts its words, or the right page of a spread.
    const place = [...SPREAD_LAYOUTS, ...PAGE_LAYOUTS].find((l) => l.id === design.preset)?.words ?? (isPagePreset(design.preset) ? 'bottom' : 'right');
    const box = newTextBox(place, wordsForBox());
    setTexts([...texts, box]);
    selectText(box.id);
  };
  /** A passage of the work, or all of them, put into the selected box. */
  const takeWords = (which: string) => {
    if (!which) return;
    setBox({ text: which === 'all' ? prose.join('\n\n') : prose[Number(which)] ?? '' });
  };
  const capPicker = useRef<HTMLInputElement>(null);
  const [keepingCap, setKeepingCap] = useState(false);
  /**
   * The picture comes first and the page is designed around it: when a
   * picture arrives in a storybook page's first frame, the page takes the
   * picture's shape, whole, at the width the frame had. A picture taller
   * than wide dropped across a whole spread takes one page of it instead,
   * since a portrait wants a page, not a spread.
   */
  const firstArt = firstPanel ? pictures(firstPanel.id)[0] : undefined;
  /** How the page is shaped to its first picture: at the frame's width, or one page of a spread for a portrait dropped across it. */
  const shapeToFirst = (): Partial<PageDesign> | null => {
    if (!book || !firstArt?.width || !firstArt.height || !firstPanel) return null;
    const f = frames[firstPanel.id];
    if (!f) return null;
    const portraitAcross = f.width >= 99 && firstArt.width < firstArt.height && design.format === 'spread';
    const share = portraitAcross ? { width: 50, side: 'left' as const }
      : { width: Math.round(f.width), side: f.x < 1 ? 'left' as const : f.x + f.width > 99 ? 'right' as const : 'center' as const };
    return pageToPicture(design, firstPanel.id, firstArt, share);
  };
  const shaped = (next: Partial<PageDesign>) => {
    patch(next);
    setMessage(`The ${design.format} took the picture's shape, whole: ${next.size!.width} by ${next.size!.height} in. Save the layout to keep it.`);
  };
  // A picture arriving while the page is open, or already there when it is
  // opened and cropped by its frame (an upload made from the script view,
  // or a page laid out before pictures were shown whole): the page takes
  // the picture's shape, unless a height was set on purpose.
  const sawArt = useRef<string | undefined>(undefined);
  useEffect(() => {
    const was = sawArt.current;
    sawArt.current = firstArt?.id;
    if (!book || was || !firstArt?.width || !firstArt.height || !firstPanel || design.size) return;
    const f = frames[firstPanel.id];
    if (!f) return;
    const ratio = pageRatio(design, firstArt);
    const cropped = Math.abs((f.width / f.height) * ratio - firstArt.width / firstArt.height) > 0.02;
    if (!cropped) return;
    const next = shapeToFirst();
    if (next) shaped(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstArt?.id]);
  const picker = useRef<HTMLInputElement>(null);
  // How the page is to be shaped by its picture: how wide the picture runs
  // across it, and from which side. Read off the frame when it is selected.
  const [toPicture, setToPicture] = useState<{ width: number; side: 'left' | 'right' | 'center' }>({ width: 50, side: 'left' });
  useEffect(() => {
    if (!frame) return;
    // Half the spread from the left is the usual ask; a frame already placed
    // by hand says where it is.
    const placed = frame.width < 100;
    setToPicture({ width: placed ? Math.round(frame.width) : design.format === 'spread' ? 50 : 100, side: placed && frame.x >= 1 ? (frame.x + frame.width > 99 ? 'right' : 'center') : 'left' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  /** A picture for the first letter: kept like any picture, then named in the cap. */
  const boxPicker = useRef<HTMLInputElement>(null);
  const [keepingBox, setKeepingBox] = useState(false);
  /** A picture behind the words of a box: kept like any picture, then named in the box. */
  const keepBoxImage = async (files: File[]) => {
    if (!textBox || files.length !== 1 || !universeId) return;
    setKeepingBox(true);
    try {
      const kept = await editorialApi.uploadPicture(universeId, files[0], null, 'reference');
      setStyle({ box: { ...frameOf, image: kept.url } });
    } catch (e) { setMessage(`Could not keep that picture: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setKeepingBox(false); }
  };
  /** A frame for the page's backdrop: added, filled, and opened for its picture. */
  const addBackdrop = async () => {
    setSaving(true);
    try {
      const added = await editorialApi.addWorkPanel(page.id);
      const side = backdropSide(design, frames);
      change({ ...design, frames: { ...frames, [added.id]: backdropFrame(side) } });
      onChanged();
      setSelected(added.id); setSelectedText(null); setTab('panel');
      setMessage(`A frame for the backdrop${side === 'both' ? '' : `, on the ${side} page`}. Choose its picture, then save the layout.`);
    } catch (e) { setMessage(`Could not add the backdrop: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setSaving(false); }
  };
  const keepCap = async (files: File[]) => {
    if (!textBox || files.length !== 1 || !universeId) return;
    setKeepingCap(true);
    try {
      const kept = await editorialApi.uploadPicture(universeId, files[0], null, 'reference');
      setStyle({ dropCap: { ...cap, on: true, image: kept.url } });
    } catch (e) { setMessage(`Could not keep that picture: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setKeepingCap(false); }
  };
  const removeText = () => {
    if (!textBox) return;
    setTexts(texts.filter((t) => t.id !== textBox.id));
    setSelectedText(null); setTab('page');
  };
  const startBox = (e: PointerEvent<HTMLElement>, id: string, resize: boolean) => {
    if (saving || busy || e.button !== 0 || !canvas.current) return;
    const box = texts.find((t) => t.id === id);
    if (!box) return;
    e.preventDefault(); e.stopPropagation(); e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId);
    selectText(id);
    const rect = canvas.current.getBoundingClientRect();
    // Sizing starts from the height the box has on the page, so the first drag
    // does not snap it to nothing.
    const el = resize ? e.currentTarget.parentElement as HTMLElement : e.currentTarget;
    const boxHeight = box.height ?? el.getBoundingClientRect().height / rect.height * 100;
    gesture.current = { startX: e.clientX, startY: e.clientY, id, resize, frame: frames[id] ?? { x: 0, y: 0, width: 0, height: 0, imageX: 50, imageY: 50 }, before: design, width: rect.width, height: rect.height, boxId: id, box, boxHeight };
  };
  const movedBox = (g: NonNullable<typeof gesture.current>, dx: number, dy: number): TextBox => {
    const b = g.box!;
    return g.resize
      ? { ...b, width: clamp(b.width + dx, 5, 100 - b.x), height: clamp((g.boxHeight ?? 10) + dy, 2, 100 - b.y) }
      : { ...b, x: clamp(b.x + dx, 0, 100 - b.width), y: clamp(b.y + dy, 0, 100 - (b.height ?? 0)) };
  };
  const keyMoveBox = (e: KeyboardEvent<HTMLElement>, id: string, resize: boolean) => {
    if (saving || busy || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    const box = texts.find((t) => t.id === id);
    if (!box) return;
    e.preventDefault(); e.stopPropagation(); selectText(id);
    const step = e.shiftKey ? 5 : 0.5;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    const el = resize ? e.currentTarget.parentElement as HTMLElement : e.currentTarget;
    const boxHeight = box.height ?? (canvas.current ? el.getBoundingClientRect().height / canvas.current.getBoundingClientRect().height * 100 : 10);
    setTexts(texts.map((t) => (t.id === id ? movedBox({ box, boxHeight, resize } as never, dx, dy) : t)));
  };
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
            onTextPointerDown={startText} onTextKeyDown={keyMoveText} canvasRef={canvas}
            selectedText={selectedText} onSelectText={selectText} onTextBoxPointerDown={startBox} onTextBoxKeyDown={keyMoveBox} />
        </div>
        <p className="page-designer__hint">{preview ? 'Reading preview · Your page, without the editing guides.' : book ? 'Select a frame or a box of words · Drag to move, its corner to size it · Drop or paste an image into a frame' : 'Select a panel · Drag to move · Drag a caption or balloon to place it, its corner to set how wide it runs · Drop or paste an image to add artwork'}</p>
        <p className="page-designer__save-state" role="status">{message || (dirty ? 'Unsaved layout changes' : 'Layout up to date')}</p>
      </div>
      {!preview && <aside className="page-designer__inspector" aria-label="Design controls">
        <div className="page-designer__tabs">
          <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={tab === 'page'} onClick={() => setTab('page')}>Page design</button>
          <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={tab === 'panel'} onClick={() => setTab('panel')}>{book ? 'Frame' : 'Panel'} {panel?.panelNumber ?? ''}</button>
          {book && <button type="button" className="editorial-button editorial-button--toggle" aria-pressed={tab === 'text'} onClick={() => setTab('text')}>Words</button>}
        </div>
        <fieldset className="page-designer__controls" disabled={saving || busy}>
          {tab === 'page' ? <>
            {/* Each form has its own ways of laying out a page. A comic page has a
                rhythm of panels; a storybook spread has its pictures across the
                pages or on one of them, with the words on the other; a plate in
                prose is one illustration and has no layout to choose. */}
            {book ? <div className="page-designer__section"><h2>Lay out the spread.</h2><p>Pictures across both pages, one to a page, or several small ones. Every frame can be dragged and sized afterwards; the layout is where it starts.</p>
              <div className="page-designer__presets page-designer__presets--spread">{SPREAD_LAYOUTS.map((item) => <button type="button" key={item.id}
                className={`editorial-button editorial-button--secondary page-designer__preset${design.preset === item.id ? ' is-selected' : ''}`}
                aria-pressed={design.preset === item.id} title={item.detail} onClick={() => void preset(item.id, item.count, item.words)}>
                <span className="page-designer__diagram page-designer__diagram--spread" aria-hidden="true">{layoutFrames(item.count, item.id).map((f, i) => <i key={i} style={{ left: `${f.x}%`, top: `${f.y}%`, width: `${f.width}%`, height: `${f.height}%` }} />)}{item.words && <b style={{ left: `${WORDS_PLACES[item.words].x}%` }} />}</span>
                <strong>{item.name}</strong><small>{item.detail}</small>
              </button>)}</div>
              <h3>Or a single page.</h3><p>One side of a spread: two of these face each other in the printed book, so a page for each part of the story reads as a spread for every two.</p>
              <div className="page-designer__presets page-designer__presets--spread">{PAGE_LAYOUTS.map((item) => <button type="button" key={item.id}
                className={`editorial-button editorial-button--secondary page-designer__preset${design.preset === item.id ? ' is-selected' : ''}`}
                aria-pressed={design.preset === item.id} title={item.detail} onClick={() => void preset(item.id, item.count, item.words)}>
                <span className="page-designer__diagram page-designer__diagram--page" aria-hidden="true">{layoutFrames(item.count, item.id).map((f, i) => <i key={i} style={{ left: `${f.x}%`, top: `${f.y}%`, width: `${f.width}%`, height: `${f.height}%` }} />)}{item.words && <b style={{ left: `${WORDS_PLACES[item.words].x}%`, top: `${WORDS_PLACES[item.words].y}%`, width: `${WORDS_PLACES[item.words].width}%` }} />}</span>
                <strong>{item.name}</strong><small>{item.detail}</small>
              </button>)}</div>
              {page.panels.length > 0 && <button type="button" className="editorial-link" onClick={() => patch({ frames: {} })}>Put the frames back where the layout has them</button>}
            </div>
            : plated ? <div className="page-designer__section"><h2>One illustration.</h2><p>A plate is one picture, at the picture's own shape, standing on the page it is read on. There is no layout to choose; drop the picture into its frame.</p>
              {page.panels.length === 0 && <button type="button" className="editorial-button editorial-button--secondary" onClick={onAddPanel}>+ Add its frame</button>}
            </div>
            : <div className="page-designer__section"><h2>Set the rhythm.</h2><p>A layout is a starting point. Shape every frame to fit the story.</p>
              <div className="page-designer__presets">{LAYOUTS.map((item) => <button type="button" key={item.id}
                className={`editorial-button editorial-button--secondary page-designer__preset${design.preset === item.id ? ' is-selected' : ''}`}
                aria-pressed={design.preset === item.id} title={item.detail} onClick={() => void preset(item.id, item.count)}>
                <span className="page-designer__diagram" aria-hidden="true">{layoutFrames(item.count, item.id).map((f, i) => <i key={i} style={{ left: `${f.x}%`, top: `${f.y}%`, width: `${f.width}%`, height: `${f.height}%` }} />)}</span>
                <strong>{item.name}</strong><small>{page.panels.length ? 'Fits your panels' : `${item.count} panels`}</small>
              </button>)}</div>
              <button type="button" className="editorial-link" onClick={() => { if (page.panels.length) patch({ frames: {} }); else void preset('grid', 1); }}>{page.panels.length ? 'Reset frame positions' : 'Start with a single splash panel'}</button>
            </div>}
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
            <div className="page-designer__section"><h3>{book ? 'The page' : 'Paper & spacing'}</h3>
              <label className="page-designer__field">{book ? 'Shape' : 'Page format'}<select className="editorial-field__input" value={design.format} onChange={(e) => patch({ format: e.target.value as PageDesign['format'], size: e.target.value === 'custom' ? design.size ?? { width: 8, height: 10 } : undefined })}>{Object.entries(PAGE_FORMATS).map(([id, f]) => <option key={id} value={id}>{f.label}</option>)}</select></label>
              {PAGE_WIDTHS[design.format] && <label className="page-designer__field">Height in inches · the {design.format} is {PAGE_WIDTHS[design.format]} wide<input type="number" className="editorial-field__input" min={2} max={40} step={0.05} value={design.size?.height ?? Math.round(PAGE_WIDTHS[design.format]! / PAGE_FORMATS[design.format].ratio * 100) / 100} onChange={(e) => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n >= 2) patch({ size: { width: PAGE_WIDTHS[design.format]!, height: Math.round(n * 100) / 100 } }); }} /></label>}
              {book && <div className="page-designer__section page-designer__section--nested"><h3>Behind the words</h3>
                {(() => { const backdrop = page.panels.find((p) => frames[p.id]?.background); return backdrop
                  ? <p>A picture fills the page behind everything else (frame {backdrop.panelNumber}). <button type="button" className="editorial-link" onClick={() => { setSelected(backdrop.id); setTab('panel'); }}>Choose or change it</button></p>
                  : <><p>{design.format === 'spread' ? 'A picture behind the words, filling the page they are on, under everything else and cropped to it.' : 'A picture filling the whole page, under the words and any other frame, cropped to the page.'}</p>
                    <button type="button" className="editorial-button editorial-button--secondary" disabled={saving || busy} onClick={() => void addBackdrop()}>+ A picture behind the words</button></>; })()}
              </div>}
              {PAGE_WIDTHS[design.format] && firstArt?.width && <div className="page-designer__pair"><button type="button" className="editorial-button editorial-button--secondary" title="The picture whole, the page as tall as it" onClick={() => { const next = shapeToFirst(); if (next) shaped(next); }}>{design.format === 'spread' ? 'Size the spread to the picture' : 'Size the page to the picture'}</button></div>}
              {PAGE_WIDTHS[design.format] && design.size && <p className="page-designer__hint">Sized to its picture. <button type="button" className="editorial-link" onClick={() => patch({ size: undefined })}>Back to the standard {design.format}</button></p>}
              {design.format === 'custom' && <div className="page-designer__coordinates">
                <label className="page-designer__field">Width<input type="number" className="editorial-field__input" min={0.5} max={200} step={0.25} value={design.size?.width ?? 8} onChange={(e) => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n > 0) patch({ size: { width: n, height: design.size?.height ?? 10 } }); }} /></label>
                <label className="page-designer__field">Height<input type="number" className="editorial-field__input" min={0.5} max={200} step={0.25} value={design.size?.height ?? 10} onChange={(e) => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n > 0) patch({ size: { width: design.size?.width ?? 8, height: n } }); }} /></label>
                <p className="page-designer__quiet">In any one unit: inches, centimetres, or the picture's pixels. Only the proportion is kept; the print sets the paper.</p>
              </div>}
              {onShapeAll && <button type="button" className="editorial-link" disabled={saving || busy}
                onClick={() => { if (window.confirm('Give every page of this work this shape? Each page keeps its frames and words.')) void onShapeAll({ format: design.format, size: design.size }); }}>
                Give every page of the work this shape
              </button>}
              <label className="page-designer__field">Paper<select className="editorial-field__input" value={design.paper} onChange={(e) => patch({ paper: e.target.value as PageDesign['paper'] })}>{Object.entries(PAPERS).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
              {!plated && <Range label="Gutter" value={design.gutter} max={5} step={0.2} unit="%" onChange={(gutter) => patch({ gutter })} />}
              <Range label={book ? 'Room around the pictures' : 'Page margin'} value={design.margin} max={10} step={0.5} unit="%" onChange={(margin) => patch({ margin })} />
              <Range label="Frame border" value={design.border} max={5} step={0.5} unit="px" onChange={(border) => patch({ border })} />
              {/* A frame's own words -- its caption, dialogue and sound -- can be
                  shown or hidden on any form; a storybook says its words in
                  boxes of its own and usually wants the frames silent. */}
              <label className="page-designer__check"><input type="checkbox" checked={design.showText} onChange={(e) => patch({ showText: e.target.checked })} />{book || plated ? "Show the frames' own words (caption, dialogue, sound)" : 'Show captions, dialogue & sound'}</label>
            </div>
            {book ? <div className="page-designer__section"><h3>{design.format === 'spread' ? 'More on the spread' : 'More on the page'}</h3><p>{design.format === 'spread' ? 'Another frame takes a small place on the right page; words go where you drag them.' : 'Another frame takes a small place at the foot; words go where you drag them.'}</p>
              <button type="button" className="editorial-button editorial-button--secondary" onClick={onAddPanel}>+ Add a frame</button>
              {' '}
              <button type="button" className="editorial-button editorial-button--secondary" title={prose.length && !texts.length ? "A box carrying this part's words" : 'A box of words to write in'} onClick={addText}>{prose.length && !texts.length ? "+ Add the part's words" : '+ Add words'}</button></div>
            : !plated && <div className="page-designer__section"><h3>The next moment</h3><p>New panels reflow the page so every frame has room.</p><button type="button" className="editorial-button editorial-button--secondary" onClick={onAddPanel}>+ Add panel</button></div>}
          </> : tab === 'text' ? (textBox ? <>
            <div className="page-designer__section"><h3>The words</h3>
              <textarea className="editorial-field__input page-designer__words" aria-label="The words" value={textBox.text} onChange={(e) => setBox({ text: e.target.value })} />
              {prose.length > 0 && <label className="page-designer__field">From the work<select className="editorial-field__input" value="" onChange={(e) => takeWords(e.target.value)}>
                <option value="">Put the work's words in this box…</option>
                <option value="all">{prose.length === 1 ? 'Its one passage' : `All ${prose.length} passages`}</option>
                {prose.map((p, i) => <option key={i} value={i}>{`Passage ${i + 1} · ${excerpt(p)}`}</option>)}
              </select></label>}
              <div className="page-designer__coordinates">{(['x', 'y', 'width'] as const).map((key) => <label key={key} className="page-designer__field">{({ x: 'Left', y: 'Top', width: 'Width' })[key]} %<input type="number" className="editorial-field__input" min={key === 'width' ? 5 : 0} max={100} step={0.5} value={Math.round(textBox[key] * 10) / 10} onChange={(e) => { const n = e.target.valueAsNumber; if (Number.isFinite(n)) setBox({ [key]: n }); }} /></label>)}
                <label className="page-designer__field">Height %<input type="number" className="editorial-field__input" min={0} max={100} step={0.5} value={textBox.height === undefined ? '' : Math.round(textBox.height * 10) / 10} placeholder="as tall as its words" onChange={(e) => { const n = e.target.valueAsNumber; setBox({ height: Number.isFinite(n) && n > 0 ? n : undefined }); }} /></label></div>
            </div>
            <div className="page-designer__section"><h3>Type</h3>
              <label className="page-designer__field">Face<select className="editorial-field__input" value={FONT_CHOICES.some((f) => f.family === style.font) ? style.font : '__other'} onChange={(e) => { if (e.target.value !== '__other') { ensureFont(e.target.value); setStyle({ font: e.target.value }); } }}>
                {FONT_CHOICES.map((f) => <option key={f.family} value={f.family}>{f.family} · {f.note}</option>)}
                <option value="__other">Another Google Font, by name…</option>
              </select></label>
              <label className="page-designer__field">Google Font name<input type="text" className="editorial-field__input" value={style.font} placeholder="e.g. Pacifico" onChange={(e) => setStyle({ font: e.target.value })} onBlur={(e) => ensureFont(e.target.value)} /></label>
              <Range label="Size" value={style.size} min={0.8} max={12} step={0.1} unit="% of page" onChange={(size) => setStyle({ size })} />
              <Range label="Line height" value={style.lineHeight} min={0.9} max={2.4} step={0.05} unit="" onChange={(lineHeight) => setStyle({ lineHeight })} />
              <label className="page-designer__field page-designer__swatch">Color<input type="color" value={/^#[0-9a-fA-F]{6}$/.test(style.color) ? style.color : '#24221f'} onChange={(e) => setStyle({ color: e.target.value })} /><span>{style.color}</span></label>
              <div className="page-designer__coordinates">
                <label className="page-designer__field">Align<select className="editorial-field__input" value={style.align} onChange={(e) => setStyle({ align: e.target.value as TextStyle['align'] })}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
                <label className="page-designer__field">Weight<select className="editorial-field__input" value={style.weight} onChange={(e) => setStyle({ weight: e.target.value as TextStyle['weight'] })}><option value="normal">Regular</option><option value="bold">Bold</option></select></label>
              </div>
              <label className="page-designer__check"><input type="checkbox" checked={style.italic} onChange={(e) => setStyle({ italic: e.target.checked })} />Italic</label>
            </div>
            <div className="page-designer__section"><h3>The first letter</h3>
              <label className="page-designer__check"><input type="checkbox" checked={cap.on} onChange={(e) => setStyle({ dropCap: { ...cap, on: e.target.checked } })} />A large first letter</label>
              {cap.on && <>
                <Range label="How large" value={cap.scale ?? 3} min={1.5} max={8} step={0.25} unit="× the type" onChange={(scale) => setStyle({ dropCap: { ...cap, scale } })} />
                <label className="page-designer__field page-designer__swatch">Its color<input type="color" value={/^#[0-9a-fA-F]{6}$/.test(cap.color ?? '') ? cap.color : (/^#[0-9a-fA-F]{6}$/.test(style.color) ? style.color : '#24221f')} onChange={(e) => setStyle({ dropCap: { ...cap, color: e.target.value } })} /><button type="button" className="editorial-link" onClick={() => setStyle({ dropCap: { ...cap, color: '' } })}>same as the words</button></label>
                <label className="page-designer__field">Its face<input type="text" className="editorial-field__input" value={cap.font ?? ''} placeholder="same as the words, or a Google Font" onChange={(e) => setStyle({ dropCap: { ...cap, font: e.target.value } })} onBlur={(e) => ensureFont(e.target.value)} /></label>
                <p className="page-designer__quiet">Or an illustrated letter: a picture of the letter itself, drawn or uploaded, stands in for it at the same size.</p>
                {cap.image
                  ? <div className="page-designer__swatch"><img className="page-designer__cap-preview" src={mediaUrl(cap.image)} alt="" /><button type="button" className="editorial-link" onClick={() => setStyle({ dropCap: { ...cap, image: null } })}>Remove the picture</button></div>
                  : <button type="button" className="editorial-button editorial-button--secondary" disabled={keepingCap || !universeId} onClick={() => capPicker.current?.click()}>{keepingCap ? 'Keeping…' : 'Choose a picture for the letter'}</button>}
                <input ref={capPicker} type="file" accept="image/*" hidden onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void keepCap(files); }} />
              </>}
            </div>
            <div className="page-designer__section"><h3>The box</h3>
              <div className="page-designer__field">A picture behind the words
                {frameOf.image
                  ? <div className="page-designer__swatch"><img className="page-designer__cap-preview" src={mediaUrl(frameOf.image)} alt="" /><button type="button" className="editorial-link" onClick={() => setStyle({ box: { ...frameOf, image: null } })}>Remove the picture</button></div>
                  : <div><button type="button" className="editorial-button editorial-button--secondary" disabled={keepingBox || !universeId} onClick={() => boxPicker.current?.click()}>{keepingBox ? 'Keeping…' : 'Choose a picture…'}</button></div>}
                <input ref={boxPicker} type="file" accept="image/*" hidden onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; void keepBoxImage(files); }} />
              </div>
              <label className="page-designer__check"><input type="checkbox" checked={Boolean(frameOf.fill)} onChange={(e) => setStyle({ box: { ...frameOf, fill: e.target.checked ? '#ffffff' : null } })} />A fill behind the words</label>
              {frameOf.fill && <label className="page-designer__field page-designer__swatch">Fill<input type="color" value={/^#[0-9a-fA-F]{6}$/.test(frameOf.fill) ? frameOf.fill : '#ffffff'} onChange={(e) => setStyle({ box: { ...frameOf, fill: e.target.value } })} /><span>{frameOf.fill}</span></label>}
              <Range label="Opacity" value={frameOf.opacity ?? 1} min={0.1} max={1} step={0.05} unit="" onChange={(opacity) => setStyle({ box: { ...frameOf, opacity } })} />
              <Range label="Padding" value={frameOf.padding ?? 0} min={0} max={8} step={0.25} unit="% of page" onChange={(padding) => setStyle({ box: { ...frameOf, padding } })} />
              <Range label="Rounded corners" value={frameOf.radius ?? 0} min={0} max={12} step={0.5} unit="% of page" onChange={(radius) => setStyle({ box: { ...frameOf, radius } })} />
              <label className="page-designer__check"><input type="checkbox" checked={Boolean(frameOf.border)} onChange={(e) => setStyle({ box: { ...frameOf, border: e.target.checked ? { width: 2, color: '#24221f' } : null } })} />A border</label>
              {frameOf.border && <><Range label="Border width" value={frameOf.border.width} min={0.5} max={10} step={0.5} unit="px" onChange={(width) => setStyle({ box: { ...frameOf, border: { ...frameOf.border!, width } } })} />
                <label className="page-designer__field page-designer__swatch">Border color<input type="color" value={/^#[0-9a-fA-F]{6}$/.test(frameOf.border.color) ? frameOf.border.color : '#24221f'} onChange={(e) => setStyle({ box: { ...frameOf, border: { ...frameOf.border!, color: e.target.value } } })} /></label></>}
              <label className="page-designer__check"><input type="checkbox" checked={Boolean(frameOf.shadow)} onChange={(e) => setStyle({ box: { ...frameOf, shadow: e.target.checked } })} />A shadow under the box</label>
            </div>
            <div className="page-designer__section"><h3>The letters</h3>
              <label className="page-designer__check"><input type="checkbox" checked={Boolean(effect.stroke)} onChange={(e) => setStyle({ effect: { ...effect, stroke: e.target.checked ? { width: 1, color: '#ffffff' } : null } })} />An outline around each letter</label>
              {effect.stroke && <><Range label="Outline width" value={effect.stroke.width} min={0.5} max={5} step={0.25} unit="px" onChange={(width) => setStyle({ effect: { ...effect, stroke: { ...effect.stroke!, width } } })} />
                <label className="page-designer__field page-designer__swatch">Outline color<input type="color" value={/^#[0-9a-fA-F]{6}$/.test(effect.stroke.color) ? effect.stroke.color : '#ffffff'} onChange={(e) => setStyle({ effect: { ...effect, stroke: { ...effect.stroke!, color: e.target.value } } })} /></label></>}
              <label className="page-designer__check"><input type="checkbox" checked={Boolean(effect.shadow)} onChange={(e) => setStyle({ effect: { ...effect, shadow: e.target.checked } })} />A shadow under the letters</label>
            </div>
            <div className="page-designer__section"><button type="button" className="editorial-link editorial-link--discard" onClick={removeText}>Remove these words</button></div>
          </> : <div className="page-designer__section"><h2>Words on the page.</h2><p>{prose.length && !texts.length ? "This part's words are not on the page yet." : 'Select a box of words on the page to dress it, or add one.'}</p><button type="button" className="editorial-button editorial-button--secondary" onClick={addText}>{prose.length && !texts.length ? "+ Add the part's words" : '+ Add words'}</button></div>)
          : panel && frame ? <>
            <div className="page-designer__section"><h3>Frame composition</h3><p>Arrow keys move a selected frame, and a caption or balloon once it has the focus. Hold Shift for larger steps.</p>
              <div className="page-designer__coordinates">{(['x', 'y', 'width', 'height'] as const).map((key) => <label key={key} className="page-designer__field">{({ x: 'Left', y: 'Top', width: 'Width', height: 'Height' })[key]} %<input type="number" className="editorial-field__input" min={key === 'width' || key === 'height' ? 2 : 0} max={100} step={0.5} value={Math.round(frame[key] * 10) / 10} onChange={(e) => {
                const n = e.target.valueAsNumber; if (!Number.isFinite(n)) return;
                setFrame({ [key]: clamp(n, key === 'width' || key === 'height' ? 2 : 0, key === 'x' ? 100 - frame.width : key === 'y' ? 100 - frame.height : 100) });
              }} /></label>)}</div>
              {Object.keys(frame.text ?? {}).length > 0 && <button type="button" className="editorial-link"
                onClick={() => setFrame({ text: undefined })}>Return the words to their default places</button>}
            </div>
            {book && <div className="page-designer__section"><label className="page-designer__check"><input type="checkbox" checked={Boolean(frame.background)}
              onChange={(e) => (e.target.checked
                ? patch({ frames: { ...frames, [selected!]: backdropFrame(backdropSide(design, frames)) } })
                : setFrame({ background: false }))} />Behind the words, filling the page</label>
              {frame.background && design.format === 'spread' && <label className="page-designer__field">Which page<select className="editorial-field__input" value={frame.width >= 99 ? 'both' : frame.x >= 49 ? 'right' : 'left'} onChange={(e) => patch({ frames: { ...frames, [selected!]: backdropFrame(e.target.value as BackdropSide) } })}>
                <option value="left">The left page</option><option value="right">The right page</option><option value="both">Both pages</option>
              </select></label>}
            </div>}
            <div className="page-designer__section"><h3>{pictures(panel.id).length ? 'Another picture' : 'The picture'}</h3>
              <p>Drop or paste a picture onto the frame, or choose a file.{book ? ' It is shown whole, and the page takes its shape.' : ''}</p>
              <input ref={picker} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ''; if (files.length && !busy) void onImport(panel.id, files); }} />
              <button type="button" className="editorial-button editorial-button--secondary" disabled={busy} onClick={() => picker.current?.click()}>Choose a picture…</button>
            </div>
            {pictures(panel.id).length > 0 && <div className="page-designer__section"><h3>{book ? 'The picture' : 'The picture in the frame'}</h3>
              <p>{book ? 'Shown whole, at its own shape; nothing is cropped. Drag it to place it; its corner sizes it.' : "The frame's corner handle sizes the frame; these size the picture inside it."}</p>
              {!book && pictures(panel.id)[0]?.width && pictures(panel.id)[0]?.height ? <div className="page-designer__pair">
                <button type="button" className="editorial-button editorial-button--secondary"
                  onClick={() => { const next = frameForPicture(frame, pageRatio(design, pictures(page.panels[0]?.id ?? '')[0] ?? null), pictures(panel.id)[0]); patch({ frames: { ...frames, [selected!]: next } }); }}>
                  Size the frame to the picture
                </button>
                {/* The other way round: the page takes the picture's shape and
                    the frame fills it, so nothing of the page shows around. A
                    frame sized to its picture on a taller page leaves the rest
                    of the page bare below it, which is a page choice, not a
                    frame one. */}
                {page.panels[0]?.id === panel.id && !PAGE_WIDTHS[design.format] && <button type="button" className="editorial-button editorial-button--secondary"
                  onClick={() => patch({ format: 'picture', frames: { ...frames, [selected!]: { ...frame, x: 0, y: 0, width: 100, height: 100, fit: 'cover', imageScale: IMAGE_SCALE.default, imageX: 50, imageY: 50 } } })}>
                  Make the page the picture's size
                </button>}
              </div> : null}
              {/* The page shaped by the picture: the picture runs as wide across
                  the page as asked, from the side asked, and the page's height
                  follows, so the picture fills it top to bottom. A spread stays
                  a spread; the picture may stop at the fold, cross it, or take
                  both pages. */}
              {PAGE_WIDTHS[design.format] && pictures(panel.id)[0]?.width && pictures(panel.id)[0]?.height ? <div className="page-designer__section page-designer__section--nested"><h3>{design.format === 'spread' ? 'The spread to the picture' : 'The page to the picture'}</h3>
                <p>{design.format === 'spread' ? "The spread keeps its width; its height follows the picture at the width you give it, so the picture runs from the top edge to the bottom. Half is one page; more crosses the fold." : 'The page keeps its width; its height follows the picture at the width you give it.'}</p>
                <Range label={design.format === 'spread' ? 'Picture across the spread' : 'Picture across the page'} value={toPicture.width} min={10} max={100} step={1} unit="%" onChange={(width) => setToPicture((t) => ({ ...t, width }))} />
                <label className="page-designer__field">From<select className="editorial-field__input" value={toPicture.side} onChange={(e) => setToPicture((t) => ({ ...t, side: e.target.value as 'left' | 'right' | 'center' }))}>
                  <option value="left">The left edge</option><option value="right">The right edge</option><option value="center">The middle</option>
                </select></label>
                <button type="button" className="editorial-button editorial-button--secondary" onClick={() => { const next = pageToPicture(design, selected!, pictures(panel.id)[0], toPicture); if (next) patch(next); }}>
                  {design.format === 'spread' ? 'Size the spread to the picture' : 'Size the page to the picture'}
                </button>
              </div> : null}
              {!book && <><label className="page-designer__field">Fit<select className="editorial-field__input" value={frame.fit ?? 'cover'} onChange={(e) => setFrame({ fit: e.target.value as PanelFrame['fit'] })}>
                <option value="cover">Fill the frame, cropped at the edges</option>
                <option value="contain">The whole picture, inside the frame</option>
              </select></label>
              <Range label="Scale" value={frame.imageScale ?? IMAGE_SCALE.default} min={IMAGE_SCALE.min} max={IMAGE_SCALE.max} step={5} unit="%" onChange={(imageScale) => setFrame({ imageScale })} />
              <Range label="Horizontal position" value={frame.imageX} max={100} step={1} unit="%" onChange={(imageX) => setFrame({ imageX })} />
              <Range label="Vertical position" value={frame.imageY} max={100} step={1} unit="%" onChange={(imageY) => setFrame({ imageY })} /></>}
              {(frame.imageScale ?? IMAGE_SCALE.default) !== IMAGE_SCALE.default || frame.fit === 'contain' || frame.imageX !== 50 || frame.imageY !== 50
                ? <button type="button" className="editorial-link" onClick={() => setFrame({ imageScale: IMAGE_SCALE.default, fit: 'cover', imageX: 50, imageY: 50 })}>Back to filling the frame</button> : null}
            </div>}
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
