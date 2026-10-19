/**
 * A picture's layers, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"; 2026-10-19): its subject cut out from its background, so the
 * two can drift apart slowly, like a moving desktop picture. The cut-out is a
 * mask made by a background-removal model (BiRefNet) on the universe's ComfyUI
 * picture service; the browser makes the two layers from the picture and its
 * mask (src/editorial/drift.ts), so only the mask is kept.
 *
 * ComfyUI is told the picture by uploading it, then given a graph that loads
 * it, finds its subject and saves the mask as an image; the mask is collected
 * by asking for the graph's history, as server/imageAgent.js does.
 *
 * In Desk, on a Mac, the subject is found on the Mac itself: macOS's own subject
 * lifting (the engine behind "Lift subject from background" in Photos), through
 * a small helper Desk carries (desk/native/lift.swift). Nothing is sent to the
 * picture service then ("can't that app do the picture separation without
 * sending to comfyui?", 2026-10-19). Elsewhere it is the picture service's.
 *
 * The card may be shared with a language model that fills it (as on the first
 * try, 2026-10-19: out of memory with 28 MiB free). When the picture service's
 * options name a GPU lease broker and profile ({"lease": {"broker", "profile",
 * "priority"}}), or this server's environment does (CONTESORA_GPU_LEASE_URL,
 * CONTESORA_GPU_LEASE_PROFILE), the separation holds a short lease, and the
 * broker gives the card back to whatever it moved when the lease is released.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env.js';
import { parseSourceOptions } from './pictureServices.js';

export const SEPARATION_MODEL = 'BiRefNet.safetensors';
const SEPARATE_TIMEOUT_MS = 180_000;
const base = (endpoint) => String(endpoint ?? '').replace(/\/+$/, '');
const wait = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('stopped')); }, { once: true });
});

/** The subject-lifting helper Desk carries, when this is a Mac that has it (or CONTESORA_LIFT_BIN names one). */
export function liftHelper() {
  const named = env('LIFT_BIN');
  const carried = fileURLToPath(new URL('../bin/contesora-lift', import.meta.url));
  if (named) return existsSync(named) ? named : null;
  return process.platform === 'darwin' && existsSync(carried) ? carried : null;
}

/** A picture with no subject to set apart: said as it is, not as a failure. */
export class NoSubject extends Error {}

/** The picture's subject as a mask, found on this Mac by the helper. `signal` stops it. */
export async function liftHere(helper, { bytes, contentType = 'image/png', signal }) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'contesora-lift-'));
  try {
    const input = path.join(dir, `picture${contentType === 'image/jpeg' ? '.jpg' : contentType === 'image/webp' ? '.webp' : '.png'}`);
    const output = path.join(dir, 'mask.png');
    await writeFile(input, bytes);
    await new Promise((resolve, reject) => {
      execFile(helper, [input, output], { timeout: 60_000, signal }, (error, _said, complaint) => {
        if (!error) return resolve();
        if (error.code === 3) return reject(new NoSubject('No subject was found in this picture to set apart from its background.'));
        return reject(new Error(`This Mac could not separate it: ${String(complaint || error.message).trim().slice(0, 200)}`));
      });
    });
    return await readFile(output);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The lease to hold while separating with a picture service, or null when nothing names a broker. */
export function leaseFor(source) {
  const named = parseSourceOptions(source?.options)?.lease ?? {};
  const broker = named.broker || env('GPU_LEASE_URL');
  const profile = named.profile || env('GPU_LEASE_PROFILE');
  return broker && profile ? { broker: base(broker), profile: String(profile), priority: Number(named.priority) || 700 } : null;
}

/** Runs `work` holding a lease on the GPU when there is one to hold, and releases it however `work` ends. */
export async function withLease(lease, work, { signal, onStage = () => {} } = {}) {
  if (!lease) return work();
  onStage('leasing');
  const asked = await fetch(`${lease.broker}/leases/acquire`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ profile_id: lease.profile, owner: 'contesora-inspiration', priority: lease.priority, preemptible: false, ttl_seconds: 300, wait_seconds: 60, reason: "Inspiration: separating a picture's subject" }),
    signal,
  });
  if (!asked.ok) throw new Error(`The GPU could not be reserved (${asked.status}): ${(await asked.text()).slice(0, 200)}`);
  const { id } = await asked.json();
  try {
    return await work();
  } finally {
    await fetch(`${lease.broker}/leases/${id}/release`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unload: true, restore_preempted: true }),
    }).catch((error) => console.warn(`inspiration: the GPU lease ${id} was not released (${error.message}); it expires on its own`));
  }
}

/** Whether the service has the background-removal model this uses. */
export async function canSeparate(endpoint, { signal } = {}) {
  const res = await fetch(`${base(endpoint)}/object_info/LoadBackgroundRemovalModel`, { signal: signal ?? AbortSignal.timeout(10_000) });
  if (!res.ok) return false;
  const info = await res.json();
  const choice = info?.LoadBackgroundRemovalModel?.input?.required?.bg_removal_name;
  const options = Array.isArray(choice?.[0]) ? choice[0] : (choice?.[1]?.options ?? []);
  return options.includes(SEPARATION_MODEL);
}

/** The graph: the uploaded picture, its subject found, the mask saved as an image. */
export function separationGraph(image) {
  return {
    1: { class_type: 'LoadImage', inputs: { image } },
    2: { class_type: 'LoadBackgroundRemovalModel', inputs: { bg_removal_name: SEPARATION_MODEL } },
    3: { class_type: 'RemoveBackground', inputs: { bg_removal_model: ['2', 0], image: ['1', 0] } },
    4: { class_type: 'MaskToImage', inputs: { mask: ['3', 0] } },
    5: { class_type: 'SaveImage', inputs: { images: ['4', 0], filename_prefix: 'contesora-layers' } },
  };
}

/**
 * The picture's subject, as a mask (white where the subject is), from the service at `endpoint`.
 * `onStage` hears what it is doing; `signal` stops it.
 */
export async function separate({ endpoint, bytes, contentType = 'image/png', signal, onStage = () => {} }) {
  const at = base(endpoint);
  if (!at) throw new Error('No picture service to separate it with.');
  if (!(await canSeparate(at, { signal }))) {
    throw new Error(`The picture service has no ${SEPARATION_MODEL.replace(/\.safetensors$/, '')} model to separate a picture's subject with.`);
  }
  onStage('uploading');
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const extension = contentType === 'image/jpeg' ? '.jpg' : contentType === 'image/webp' ? '.webp' : '.png';
  const form = new FormData();
  form.append('image', new Blob([bytes], { type: contentType }), `contesora-layers-${digest}${extension}`);
  form.append('overwrite', 'true');
  const uploaded = await fetch(`${at}/upload/image`, { method: 'POST', body: form, signal });
  if (!uploaded.ok) throw new Error(`The picture service would not take the picture (${uploaded.status}).`);
  const { name, subfolder } = await uploaded.json();

  onStage('separating');
  const queued = await fetch(`${at}/prompt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: separationGraph(subfolder ? `${subfolder}/${name}` : name), client_id: 'contesora-layers' }),
    signal,
  });
  if (!queued.ok) throw new Error(`The picture service refused the separation (${queued.status}): ${(await queued.text()).slice(0, 300)}`);
  const { prompt_id: promptId } = await queued.json();
  if (!promptId) throw new Error('The picture service accepted the separation but named no job.');

  const deadline = Date.now() + SEPARATE_TIMEOUT_MS;
  for (;;) {
    if (Date.now() > deadline) throw new Error(`No mask came back after ${Math.round(SEPARATE_TIMEOUT_MS / 1000)}s.`);
    await wait(1500, signal);
    const res = await fetch(`${at}/history/${promptId}`, { signal });
    if (!res.ok) continue;
    const entry = (await res.json())?.[promptId];
    if (!entry) continue;
    if (entry.status?.status_str === 'error') {
      const said = (entry.status?.messages ?? []).filter(([kind]) => kind === 'execution_error').map(([, d]) => d?.exception_message).filter(Boolean);
      throw new Error(`The separation failed: ${said.join('; ') || 'no reason given'}`);
    }
    const image = Object.values(entry.outputs ?? {}).flatMap((o) => o.images ?? []).find((i) => i.type === 'output');
    if (!image) continue;
    onStage('collecting');
    const query = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder ?? '', type: image.type });
    const mask = await fetch(`${at}/view?${query}`, { signal });
    if (!mask.ok) throw new Error(`The mask could not be collected (${mask.status}).`);
    return Buffer.from(await mask.arrayBuffer());
  }
}
