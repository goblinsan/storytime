import type { CSSProperties, KeyboardEvent, PointerEvent, Ref } from 'react';
import type { MediaAsset, WorkPage } from '../api';
import { transferredFiles } from '../panelImport';
import { artworkStyle, framesFor, letteringOf, LETTERING_NAMES, pageRatio, type PageDesign } from '../pageDesign';
import { mediaUrl } from '../mediaUrl';

export default function PageCanvas({ page, design, pictures, selected, preview = false, miniature = false,
  onSelect, onPointerDown, onKeyDown, onTextPointerDown, onTextKeyDown, canvasRef, onImport,
}: {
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
  return <div className={`page-canvas page-canvas--${design.paper}${miniature ? ' page-canvas--mini' : ''}${preview ? ' page-canvas--preview' : ''}`}
    style={{ aspectRatio: ratio, '--page-margin': `${design.margin}%`, '--page-border': `${design.border}px` } as CSSProperties}>
    <div className="page-canvas__area" ref={canvasRef}>
      {page.panels.map((panel) => {
        const frame = frames[panel.id];
        const art = pictures(panel.id)[0];
        const movable = Boolean(onTextPointerDown) && !preview && !miniature;
        return <div key={panel.id} className={`page-canvas__slot${selected === panel.id && !preview ? ' is-selected' : ''}`}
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
              <div className="page-canvas__placeholder">
                <span className="page-canvas__ghost-number">{String(panel.panelNumber).padStart(2, '0')}</span>
                {!miniature && <><strong>{panel.framing || 'An unwritten moment'}</strong>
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
      {page.panels.length === 0 && !miniature && <div className="page-canvas__blank"><span>01</span><h2>A page of possibilities.</h2><p>Choose a layout to start your story.</p></div>}
    </div>
    {design.paper !== 'none' && <span className="page-canvas__folio">{page.pageNumber}</span>}
  </div>;
}
