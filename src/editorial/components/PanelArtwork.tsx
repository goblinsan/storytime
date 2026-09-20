import { useEffect, useRef, useState } from 'react';
import { editorialApi, type CanonRequest, type MediaAsset, type PanelImagePrompt, type PanelImageSettings, type WorkPanel } from '../api';
import { transferredFiles } from '../panelImport';
import { mediaUrl } from '../mediaUrl';

type ImagePayload = {
  proposed?: Partial<PanelImagePrompt> & { images?: string[]; prompt?: string; negative?: string };
  submitted?: PanelImagePrompt;
  imagePrompt?: PanelImageSettings;
  sourceId?: string;
  failed?: { reason?: string };
};

/** When it was asked for, short enough to sit on one line beside its state. */
const when = (row: CanonRequest) => {
  const at = row.createdAt ?? row.updatedAt;
  if (!at) return 'Earlier';
  const on = new Date(at);
  return Number.isNaN(on.valueOf()) ? 'Earlier'
    : on.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/** What became of an attempt, in the words the buttons beside it use. */
const stateOf = (row: CanonRequest, payload: ImagePayload) => {
  if (payload.failed) return 'drawing failed';
  if (row.status === 'accepted') return 'a drawing was kept';
  if (row.status === 'rejected') return 'none kept';
  return payload.proposed ? 'waiting on you' : 'being drawn';
};

export default function PanelArtwork({ panel, universeId, asked, pictures, busy, onImport, onAsked, onChanged, onSaid }: {
  panel: WorkPanel; universeId: string; asked: CanonRequest[]; pictures: MediaAsset[]; busy: boolean;
  onImport: (files: File[]) => Promise<void>; onAsked: () => void; onChanged: () => void; onSaid: (s: string) => void;
}) {
  const [editor, setEditor] = useState<{ prompt: PanelImagePrompt; previous?: CanonRequest } | null>(null);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const images = asked.filter((r) => r.artifactType === 'panel_image_request');
  const pending = images.some((r) => r.status === 'generated' && !r.payload?.proposed);
  // Finished: kept, turned down, or failed. Nothing is still owed on these, so
  // they are the ones a person means by "the old prompts".
  const finished = images.filter((r) => r.status !== 'generated');
  const open = async (button: HTMLButtonElement, previous?: CanonRequest) => {
    trigger.current = button; setLoading(true);
    try {
      const payload = previous?.payload as ImagePayload | undefined;
      const recorded = payload?.proposed?.settings ? payload.proposed as PanelImagePrompt : payload?.submitted;
      // Old proposals only recorded the positive prompt; fetch missing defaults once.
      const base = recorded ?? await editorialApi.getPanelImagePrompt(universeId, panel.id);
      const settings = payload?.imagePrompt ?? base.settings;
      setEditor({ prompt: { ...base, settings: { ...settings,
        positive: payload?.proposed?.prompt ?? settings.positive,
        negative: payload?.proposed?.negative ?? settings.negative,
        seed: recorded?.settings.seed ?? settings.seed,
      } }, previous });
    } catch (e) { onSaid(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  };
  const action = async (fn: () => Promise<void>) => {
    setActing(true);
    try { await fn(); } catch (e) { onSaid(e instanceof Error ? e.message : String(e)); }
    finally { setActing(false); }
  };
  const copy = () => action(async () => {
    if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
      throw new Error('Copy image needs a secure browser connection. You can still upload a file or paste an image copied from another app.');
    }
    const png = (async () => {
      const response = await fetch(pictures[0].url);
      if (!response.ok) throw new Error('Could not read this image.');
      const bitmap = await createImageBitmap(await response.blob());
      try {
        const canvas = document.createElement('canvas'); canvas.width = bitmap.width; canvas.height = bitmap.height;
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
        return await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Could not copy this image.')), 'image/png'));
      } finally { bitmap.close(); }
    })();
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    onSaid('Image copied. Select a panel and paste to use it there.');
  });
  const forget = (rows: CanonRequest[]) => action(async () => {
    for (const row of rows) await editorialApi.forgetCanonRequest(row.id);
    onSaid(rows.length === 1 ? 'Prompt deleted.' : `${rows.length} prompts deleted.`);
    onChanged();
  });
  return <div className="panel-artwork">
    <div className="panel-artwork__actions">
      <button type="button" className="editorial-button editorial-button--secondary" disabled={busy || loading || pending}
        onClick={(e) => void open(e.currentTarget)}>{loading ? 'Reading prompt…' : pending ? 'Drawing…' : 'Draw it · edit prompt'}</button>
      <button type="button" className="editorial-link" disabled={busy} onClick={() => input.current?.click()}>Upload image</button>
    </div>
    <div className={`panel-artwork__drop${over ? ' is-over' : ''}`} tabIndex={0} role="group" aria-label={`Import artwork for panel ${panel.panelNumber}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setOver(true); } }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); if (!busy) void onImport(transferredFiles(e.dataTransfer)); }}
      onPaste={(e) => { const files = transferredFiles(e.clipboardData); if (files.length) { e.preventDefault(); e.stopPropagation(); if (!busy) void onImport(files); } }}>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="panel-artwork__file"
        aria-label={`Upload image for panel ${panel.panelNumber}`} disabled={busy}
        onChange={(e) => { const files = Array.from(e.target.files ?? []); if (files.length) void onImport(files); e.target.value = ''; }} />
      {pictures[0] && <img className="editorial-board__art" src={mediaUrl(pictures[0].url)} alt={`Artwork for panel ${panel.panelNumber}`} />}
      <p>{busy ? 'Importing…' : 'Drop an image here, or select this area and paste.'}</p>
      <small>PNG, JPEG, WebP or GIF · up to 32 MB · one image at a time</small>
    </div>
    {pictures[0] && <button type="button" className="editorial-link" disabled={acting} onClick={() => void copy()}>Copy image</button>}
    {pictures[0] && <a className="editorial-link" href={mediaUrl(pictures[0].url)} download={`panel-${panel.panelNumber}${pictures[0].url.match(/\.[a-z0-9]+$/i)?.[0] ?? '.png'}`}>Download</a>}
    {images.length > 0 && <p className="panel-artwork__history">
      {`${images.length} ${images.length === 1 ? 'prompt has' : 'prompts have'} been tried on this panel`}
      {images.length > 12 && '; the newest twelve are below'}
      {finished.length > 1 && <>
        {' · '}
        <button type="button" className="editorial-link editorial-link--discard" disabled={acting || busy}
          onClick={() => void forget(finished)}>{`Delete the ${finished.length} finished`}</button>
      </>}
    </p>}
    {images.slice(0, 12).map((row) => {
      const payload = row.payload as ImagePayload;
      const generated = row.status === 'generated' && payload.proposed;
      const drawing = row.status === 'generated' && !payload.proposed;
      // Deleting is not undoable, so the two attempts that still owe something
      // -- one being drawn, one holding candidates nobody has chosen from --
      // ask first. A finished one goes without ceremony; that is the point.
      const remove = () => {
        const warn = drawing
          ? 'This panel is still being drawn. Delete the request anyway?'
          : generated
            ? 'This attempt still has drawings you have not chosen from. Delete it and them?'
            : '';
        if (warn && !window.confirm(warn)) return;
        void forget([row]);
      };
      return <div key={row.id} className="panel-artwork__attempt">
        <p className="panel-artwork__attempt-head">
          <span>{`${when(row)} · ${stateOf(row, payload)}`}</span>
          <button type="button" className="editorial-link editorial-link--muted" disabled={acting || busy}
            onClick={remove}>Delete</button>
        </p>
        {payload.failed && <p role="alert">Drawing failed: {payload.failed.reason || 'No image returned.'}</p>}
        {generated && <div className="editorial-board__candidates">{(payload.proposed?.images ?? []).map((url, i) => <figure className="editorial-board__candidate" key={url}>
          <img src={mediaUrl(url)} alt={`Panel ${panel.panelNumber}, candidate ${i + 1}`} loading="lazy" />
          <figcaption><button type="button" className="editorial-button editorial-button--secondary" disabled={acting || busy}
            onClick={() => void action(async () => {
              const kept = await editorialApi.keepPanelPicture(universeId, panel.id, url);
              try { await editorialApi.resolveCanonRequest(row.id, 'accepted'); }
              catch (e) { onChanged(); throw new Error(`Image kept, but the request is still open: ${e instanceof Error ? e.message : String(e)}`); }
              onSaid(kept.stored ? `Panel ${panel.panelNumber} artwork kept.` : 'Image kept at its original URL; media storage is unavailable.'); onChanged();
            })}>Keep this one</button></figcaption>
        </figure>)}</div>}
        {(payload.proposed || payload.submitted || payload.failed) && <div className="panel-artwork__actions">
          <button type="button" className="editorial-link" disabled={loading || acting || busy}
            onClick={(e) => void open(e.currentTarget, row)}>{generated ? 'Edit prompt & redraw' : payload.failed ? 'Edit prompt & retry' : 'View / reuse prompt'}</button>
          {generated && <button type="button" className="editorial-link editorial-link--discard" disabled={acting}
            onClick={() => void action(async () => { await editorialApi.resolveCanonRequest(row.id, 'rejected'); onChanged(); })}>Keep none</button>}
        </div>}
      </div>;
    })}
    {editor && <PromptEditor key={editor.previous?.id ?? 'new'} initial={editor.prompt} revision={Boolean(editor.previous)}
      onClose={() => { setEditor(null); trigger.current?.focus(); }}
      onGenerate={async (settings) => {
        await editorialApi.generatePanelPicture(universeId, panel.id, settings, editor.prompt.sourceId, editor.previous?.id);
        onAsked(); onSaid(`Drawing panel ${panel.panelNumber} with your edited prompt. Earlier candidates remain available.`);
      }} />}
  </div>;
}

function PromptEditor({ initial, revision, onClose, onGenerate }: {
  initial: PanelImagePrompt; revision: boolean; onClose: () => void; onGenerate: (settings: PanelImageSettings) => Promise<void>;
}) {
  const [draft, setDraft] = useState(initial.settings);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { const element = dialog.current!; element.showModal(); return () => element.close(); }, []);
  const field = (key: keyof PanelImageSettings, value: string | number | null) => setDraft((d) => ({ ...d, [key]: value }));
  return <dialog ref={dialog} className="panel-prompt" aria-labelledby="panel-prompt-title" onCancel={(e) => { e.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={async (e) => {
      e.preventDefault(); setBusy(true); setError('');
      try { await onGenerate(draft); onClose(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); }
      finally { setBusy(false); }
    }}>
      <header><div><span className="page-designer__eyebrow">{revision ? 'Revise the drawing' : 'Create panel artwork'}</span><h2 id="panel-prompt-title">Direct the image.</h2></div><button type="button" className="editorial-link" disabled={busy} onClick={onClose}>Close</button></header>
      <p className="panel-prompt__source">{initial.sourceLabel} · {initial.model || 'No checkpoint selected'}<br />{initial.sampler} / {initial.scheduler} · {initial.batch} candidates</p>
      <p>These are the full prompts sent to ComfyUI. Edit or remove anything; nothing is appended to your words.</p>
      <fieldset disabled={busy}>
        <label className="page-designer__field">Positive prompt<textarea autoFocus className="editorial-field__input" rows={8} required maxLength={12000} value={draft.positive} onChange={(e) => field('positive', e.target.value)} /></label>
        <label className="page-designer__field">Negative prompt<textarea className="editorial-field__input" rows={3} maxLength={12000} value={draft.negative} onChange={(e) => field('negative', e.target.value)} /></label>
        <div className="panel-prompt__settings">{(['width', 'height', 'steps', 'cfg'] as const).map((key) => <label className="page-designer__field" key={key}>{({width:'Width (px)',height:'Height (px)',steps:'Steps',cfg:'Guidance (CFG)'})[key]}<input type="number" className="editorial-field__input" required min={key === 'cfg' ? 0 : key === 'steps' ? 1 : 256} max={key === 'cfg' ? 30 : key === 'steps' ? 100 : 2048} step={key === 'cfg' ? 0.1 : key === 'steps' ? 1 : 8} value={Number.isNaN(draft[key]) ? '' : draft[key]} onChange={(e) => field(key, e.target.valueAsNumber)} /></label>)}</div>
        <label className="page-designer__field">Seed (leave blank for a new variation)<input type="number" className="editorial-field__input" min={0} max={Number.MAX_SAFE_INTEGER} step={1} value={draft.seed ?? ''} onChange={(e) => field('seed', e.target.value === '' ? null : e.target.valueAsNumber)} /></label>
        <p className="panel-prompt__note">This creates a new image from text. The previous image is not sent as an image-to-image reference. Keep its seed to compare prompt changes, or clear it for a new composition.</p>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <footer><button type="button" className="editorial-link" disabled={busy} onClick={() => setDraft(initial.settings)}>Reset edits</button><button type="submit" className="editorial-button" disabled={busy || !draft.positive.trim()}>{busy ? 'Sending…' : 'Generate with this prompt'}</button></footer>
    </form>
  </dialog>;
}
