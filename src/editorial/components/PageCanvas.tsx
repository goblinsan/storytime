import type { CSSProperties, KeyboardEvent, PointerEvent, Ref } from 'react';
import type { MediaAsset, WorkPage } from '../api';
import { transferredFiles } from '../panelImport';
import { framesFor, PAGE_FORMATS, type PageDesign } from '../pageDesign';

export default function PageCanvas({ page, design, pictures, selected, preview = false, miniature = false,
  onSelect, onPointerDown, onKeyDown, canvasRef, onImport,
}: {
  page: WorkPage; design: PageDesign; pictures: (id: string) => MediaAsset[];
  selected?: string | null; preview?: boolean; miniature?: boolean;
  onImport?: (id: string, files: File[]) => void;
  onSelect?: (id: string) => void;
  onPointerDown?: (e: PointerEvent<HTMLElement>, id: string, resize: boolean) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>, id: string) => void;
  canvasRef?: Ref<HTMLDivElement>;
}) {
  const frames = framesFor(page.panels, design);
  const ratio = PAGE_FORMATS[design.format].ratio;
  return <div className={`page-canvas page-canvas--${design.paper}${miniature ? ' page-canvas--mini' : ''}${preview ? ' page-canvas--preview' : ''}`}
    style={{ aspectRatio: ratio, '--page-margin': `${design.margin}%`, '--page-border': `${design.border}px` } as CSSProperties}>
    <div className="page-canvas__area" ref={canvasRef}>
      {page.panels.map((panel) => {
        const frame = frames[panel.id];
        const art = pictures(panel.id)[0];
        return <div key={panel.id} className={`page-canvas__slot${selected === panel.id && !preview ? ' is-selected' : ''}`}
          style={{ left: `${frame.x}%`, top: `${frame.y}%`, width: `${frame.width}%`, height: `${frame.height}%`,
            padding: `${design.gutter * ratio / 2}% ${design.gutter / 2}%` }}>
          <div className="page-canvas__frame" role={onSelect && !preview ? 'button' : undefined}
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
            {art ? <img src={art.url} alt={miniature ? '' : panel.description} draggable={false}
              style={{ objectPosition: `${frame.imageX}% ${frame.imageY}%` }} /> :
              <div className="page-canvas__placeholder">
                <span className="page-canvas__ghost-number">{String(panel.panelNumber).padStart(2, '0')}</span>
                {!miniature && <><strong>{panel.framing || 'An unwritten moment'}</strong>
                  {frame.height >= 24 && <p>{panel.description || 'Select this panel to write the scene and create its artwork.'}</p>}</>}
              </div>}
            {design.showText && !miniature && <div className="page-canvas__lettering">
              {panel.caption && <p className="page-canvas__caption">{panel.caption}</p>}
              {panel.dialogue.map((line, i) => <p className="page-canvas__balloon" key={i}>
                {line.speaker && <b>{line.speaker}</b>}{line.line}
              </p>)}
              {panel.sfx.length > 0 && <p className="page-canvas__sound">{panel.sfx.join(' ')}</p>}
            </div>}
            {!preview && !miniature && <span className="page-canvas__number">{panel.panelNumber}</span>}
          </div>
          {!preview && selected === panel.id && <button className="page-canvas__resize" type="button"
            aria-label={`Resize panel ${panel.panelNumber}`} title="Drag to resize; use the frame controls for precise sizing"
            onPointerDown={(e) => onPointerDown?.(e, panel.id, true)} onKeyDown={(e) => onKeyDown?.(e, panel.id)} />}
        </div>;
      })}
      {page.panels.length === 0 && !miniature && <div className="page-canvas__blank"><span>01</span><h2>A page of possibilities.</h2><p>Choose a layout to start your story.</p></div>}
    </div>
    <span className="page-canvas__folio">{page.pageNumber}</span>
  </div>;
}
