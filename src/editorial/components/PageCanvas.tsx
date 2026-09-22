import type { CSSProperties, KeyboardEvent, PointerEvent, Ref } from 'react';
import type { MediaAsset, WorkPage } from '../api';
import { transferredFiles } from '../panelImport';
import { useEffect } from 'react';
import Marked from './Marked';
import { artworkStyle, fontsOf, framesFor, letteringOf, LETTERING_NAMES, pageRatio, textBoxStyle, type PageDesign } from '../pageDesign';
import { mediaUrl } from '../mediaUrl';
import { ensureFonts } from '../fonts';

export default function PageCanvas({ page, design, pictures, selected, preview = false, miniature = false,
  onSelect, onPointerDown, onKeyDown, onTextPointerDown, onTextKeyDown, canvasRef, onImport,
  selectedText, onSelectText, onTextBoxPointerDown, onTextBoxKeyDown,
}: {
  /** The box of words chosen in the designer. */
  selectedText?: string | null;
  onSelectText?: (id: string) => void;
  /** Given, a box of words can be dragged about the page and resized. */
  onTextBoxPointerDown?: (e: PointerEvent<HTMLElement>, id: string, resize: boolean) => void;
  onTextBoxKeyDown?: (e: KeyboardEvent<HTMLElement>, id: string, resize: boolean) => void;
  page: WorkPage; design: PageDesign; pictures: (id: string) => MediaAsset[];
  selected?: string | null; preview?: boolean; miniature?: boolean;
  onImport?: (id: string, files: File[]) => void;
  onSelect?: (id: string) => void;
  onPointerDown?: (e: PointerEvent<HTMLElement>, id: string, resize: boolean) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>, id: string) => void;
  /** Given, the words can be dragged out of the automatic lettering and resized. */
  onTextPointerDown?: (e: PointerEvent<HTMLElement>, panelId: string, textId: string, resize: boolean) => void;
  onTextKeyDown?: (e: KeyboardEvent<HTMLElement>, panelId: string, textId: string, resize: boolean) => void;
  canvasRef?: Ref<HTMLDivElement>;
}) {
  const frames = framesFor(page.panels, design);
  const ratio = pageRatio(design, page.panels[0] ? pictures(page.panels[0].id)[0] : null);
  const texts = design.texts ?? [];
  const movableText = Boolean(onTextBoxPointerDown) && !preview && !miniature;
  // The faces the words ask for, fetched as the page is drawn.
  useEffect(() => { ensureFonts(fontsOf(design.texts ?? [])); }, [design.texts]);
  return <div className={`page-canvas page-canvas--${design.paper}${design.format === 'spread' ? ' page-canvas--spread' : ''}${miniature ? ' page-canvas--mini' : ''}${preview ? ' page-canvas--preview' : ''}`}
    style={{ aspectRatio: ratio, '--page-margin': `${design.margin}%`, '--page-border': `${design.border}px` } as CSSProperties}>
    <div className="page-canvas__area" ref={canvasRef}>
      {/* A backdrop is drawn first, so everything else lies over it. */}
      {[...page.panels].sort((a, b) => Number(Boolean(frames[b.id]?.background)) - Number(Boolean(frames[a.id]?.background))).map((panel) => {
        const frame = frames[panel.id];
        const art = pictures(panel.id)[0];
        const movable = Boolean(onTextPointerDown) && !preview && !miniature;
        return <div key={panel.id} className={`page-canvas__slot${frame.background ? ' page-canvas__slot--background' : ''}${selected === panel.id && !preview ? ' is-selected' : ''}`}
          style={{ left: `${frame.x}%`, top: `${frame.y}%`, width: `${frame.width}%`, height: `${frame.height}%`,
            padding: `${design.gutter * ratio / 2}% ${design.gutter / 2}%` }}>
          <div className={`page-canvas__frame${selected === panel.id && !preview ? ' is-selected' : ''}`}
            role={onSelect && !preview ? 'button' : undefined}
            tabIndex={onSelect && !preview ? 0 : undefined}
            aria-label={`Panel ${panel.panelNumber}${panel.framing ? `: ${panel.framing}` : ''}`}
            aria-pressed={onSelect && !preview ? selected === panel.id : undefined}
            onClick={() => !preview && onSelect?.(panel.id)}
            onDragOver={(e) => { if (!preview && onImport && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }}
            onDrop={(e) => { if (!preview && onImport) { e.preventDefault(); e.stopPropagation(); onImport(panel.id, transferredFiles(e.dataTransfer)); } }}
            onPointerDown={(e) => !preview && onPointerDown?.(e, panel.id, false)}
            onKeyDown={(e) => {
              if (preview) return;
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect?.(panel.id); }
              else onKeyDown?.(e, panel.id);
            }}>
            {art ? <img src={mediaUrl(art.url)} alt={miniature ? '' : panel.description} draggable={false}
              style={artworkStyle(frame)} /> :
              // An empty frame's words are the studio's own reminder: read
              // back or printed, the frame is simply empty.
              <div className={`page-canvas__placeholder${preview ? ' page-canvas__placeholder--quiet' : ''}`}>
                {!preview && <span className="page-canvas__ghost-number">{String(panel.panelNumber).padStart(2, '0')}</span>}
                {!miniature && !preview && <><strong>{panel.framing || 'An unwritten moment'}</strong>
                  {frame.height >= 24 && <p>{panel.description || 'Select this panel to write the scene and create its artwork.'}</p>}</>}
              </div>}
            {design.showText && !miniature && <div className={`page-canvas__lettering${movable ? ' page-canvas__lettering--movable' : ''}`}>
              {letteringOf(panel).map((piece) => {
                const at = frame.text?.[piece.id];
                return <p key={piece.id}
                  // A piece that has been dragged is placed; the rest stay in
                  // the automatic flow, so a page nobody has lettered by hand
                  // reads exactly as it always did.
                  className={`page-canvas__${piece.kind}${at ? ' is-placed' : ''}`}
                  style={at ? { left: `${at.x}%`, top: `${at.y}%`,
                    ...(at.width === undefined ? {} : { width: `${at.width}%`, maxWidth: 'none' }) } : undefined}
                  role={movable ? 'button' : undefined}
                  tabIndex={movable ? 0 : undefined}
                  // The words are in the label as well as in the box: making
                  // them a handle must not take them out of what is read out.
                  aria-label={movable ? `Move the ${LETTERING_NAMES[piece.kind]}: ${piece.words}` : undefined}
                  onPointerDown={(e) => onTextPointerDown?.(e, panel.id, piece.id, false)}
                  onKeyDown={(e) => onTextKeyDown?.(e, panel.id, piece.id, false)}>
                  {piece.speaker && <b>{piece.speaker}</b>}{piece.words}
                  {movable && <button type="button" className="editorial-button page-canvas__text-resize"
                    aria-label={`Narrow or widen the ${LETTERING_NAMES[piece.kind]} of panel ${panel.panelNumber}`}
                    title="Drag to set how wide the words run"
                    onPointerDown={(e) => onTextPointerDown?.(e, panel.id, piece.id, true)}
                    onKeyDown={(e) => onTextKeyDown?.(e, panel.id, piece.id, true)} />}
                </p>;
              })}
            </div>}
            {!preview && !miniature && <span className="page-canvas__number">{panel.panelNumber}</span>}
          </div>
          {!preview && selected === panel.id && <button className="editorial-button page-canvas__resize" type="button"
            aria-label={`Resize panel ${panel.panelNumber}`} title="Drag to resize; use the frame controls for precise sizing"
            onPointerDown={(e) => onPointerDown?.(e, panel.id, true)} onKeyDown={(e) => onKeyDown?.(e, panel.id)} />}
        </div>;
      })}
      {page.panels.length === 0 && !miniature && texts.length === 0 && <div className="page-canvas__blank"><span>01</span><h2>A page of possibilities.</h2><p>Choose a layout to start your story.</p></div>}
      {/* The words of a storybook, set on the page itself, over whatever is
          under them. A box is its own thing to select, move and size. */}
      {texts.map((box) => (
        <div key={box.id}
          className={`page-canvas__textbox${box.style.dropCap?.on ? ' page-canvas__textbox--cap' : ''}${movableText ? ' page-canvas__textbox--movable' : ''}${selectedText === box.id && !preview ? ' is-selected' : ''}`}
          style={textBoxStyle(box) as CSSProperties}
          role={movableText ? 'button' : undefined}
          tabIndex={movableText ? 0 : undefined}
          aria-label={movableText ? `Move the words: ${box.text.slice(0, 40)}` : undefined}
          onClick={(e) => { if (movableText) { e.stopPropagation(); onSelectText?.(box.id); } }}
          onPointerDown={(e) => onTextBoxPointerDown?.(e, box.id, false)}
          onKeyDown={(e) => {
            if (!movableText) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectText?.(box.id); } else onTextBoxKeyDown?.(e, box.id, false);
          }}>
          {box.text.split(/\n+/).map((line, i) => {
            // The illustrated letter stands in for the first letter, which
            // stays in the picture's name for anyone reading with ears. A
            // mark before that letter (**Once) is stepped over, not shown.
            const lead = /^(\*\*|\*|_)?(.)/.exec(line);
            return i === 0 && box.style.dropCap?.on && box.style.dropCap.image && lead
              ? <p key={i}><img className="page-canvas__cap" src={mediaUrl(box.style.dropCap.image)} alt={lead[2]} draggable={false} /><Marked text={(lead[1] ?? '') + line.slice(lead[0].length)} /></p>
              : <p key={i}><Marked text={line} /></p>;
          })}
          {movableText && <button type="button" className="editorial-button page-canvas__textbox-resize"
            aria-label="Resize the words' box" title="Drag to size the box"
            onPointerDown={(e) => onTextBoxPointerDown?.(e, box.id, true)}
            onKeyDown={(e) => onTextBoxKeyDown?.(e, box.id, true)} />}
        </div>
      ))}
    </div>
    {design.paper !== 'none' && <span className="page-canvas__folio">{page.pageNumber}</span>}
  </div>;
}
