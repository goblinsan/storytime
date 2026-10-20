/**
 * Drawing with the author's ChatGPT, through Codex, whatever agent answers:
 * "for people that have multiple services (like me) why can't i just use
 * Codex as what serves pictures? why do i have to select it as the agent as
 * well?" (2026-10-19; docs/desk-pictures-plan.md). Used for a universe's
 * pictures when ChatGPT is chosen under "Pictures made by" in Desk settings
 * (server/pictureServices.js), and for giving a picture depth in Inspiration
 * whenever Codex is on this Mac and signed in with ChatGPT
 * (server/pictureLayers.js).
 *
 * Codex runs at its drawing reach (runner/boundary.js, CODEX_DRAW): its image
 * tool and nothing else. Its first event names the run, and the pictures it
 * drew are the ones in its folder of drawn pictures named after that run, so
 * nothing else there is touched and the author's own Codex sessions are never
 * picked up.
 */
import { readFileSync } from 'node:fs';
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { codexSignIn, discover, runTool } from '../runner/boundary.js';
import { currentRoute } from './agentRoute.js';
import { agentArgs, agentCommand, agentEnabled } from './canonAgent.js';
import { env } from './env.js';
import { isDesk, isPublic } from './profile.js';

/** Where Codex keeps its own things, the pictures it draws among them. */
export const codexHome = () => process.env.CODEX_HOME || path.join(homedir(), '.codex');

/**
 * What Desk last wrote about Codex, in the file it rewrites as things change
 * (CONTESORA_DESK_PICTURES_FILE): { path, signIn } as Desk found them, so a
 * Codex installed or signed in after this server started is known at once.
 */
function deskCodex() {
  const file = env('DESK_PICTURES_FILE');
  if (file) {
    try {
      const written = JSON.parse(readFileSync(file, 'utf8'));
      return written?.codex?.path ? written.codex : null;
    } catch { /* not written yet */ }
  }
  try {
    const found = JSON.parse(env('DESK_CODEX') ?? 'null');
    return found?.path ? { path: found.path, signIn: null } : null;
  } catch {
    return null;
  }
}

/**
 * Codex on this computer: in Desk, as Desk found it, whether or not it is the
 * agent that answers; elsewhere, named (CONTESORA_CODEX_PATH) or the
 * workstation's agent command when that is Codex. Never on the public site or
 * where agents answer on someone's runner.
 */
export async function codexHere() {
  if (isPublic() || currentRoute()?.remote) return null;
  if (isDesk()) {
    const found = deskCodex();
    return found ? { path: found.path } : null;
  }
  const named = env('CODEX_PATH');
  if (named) return path.isAbsolute(named) ? { path: named } : null;
  if (!agentEnabled()) return null;
  const [bin] = agentArgs(agentCommand());
  if (path.basename(bin ?? '') !== 'codex') return null;
  const found = path.isAbsolute(bin) ? bin : await discover('codex');
  return found ? { path: found } : null;
}

let known = { at: 0, path: null, signIn: null };

/**
 * Codex here and how it is signed in ("chatgpt", "api-key", "signed-out" or
 * "unknown"), asked of Codex at most once a minute. It draws with "chatgpt",
 * and is let try with "unknown" (an older Codex cannot say).
 */
export async function codexReady() {
  const here = await codexHere();
  if (!here) return { here: null, signIn: null };
  // In Desk, Desk says how Codex is signed in, checking again when the author asks it to; a "not signed in" more
  // than a minute old is asked again here, as the author may have signed in at a terminal since.
  const told = isDesk() ? deskCodex() : null;
  const fresh = told?.signIn === 'chatgpt' || (told?.checkedAt && Date.now() - told.checkedAt < 60_000);
  if (told?.signIn && told.path === here.path && fresh) return { here, signIn: told.signIn };
  if (known.path !== here.path || Date.now() - known.at > 60_000) known = { at: Date.now(), path: here.path, signIn: await codexSignIn(here) };
  return { here, signIn: known.signIn };
}

/** Why Codex cannot draw here, in the author's words; null when it can. */
export function cannotDraw({ here, signIn }) {
  if (!here) return isDesk() ? 'Codex is not on this Mac. Install it and sign in with ChatGPT, and it can draw.' : 'Codex is not set up here.';
  if (signIn === 'signed-out') return 'Codex is not signed in. Run "codex login" in a terminal and sign in with ChatGPT.';
  if (signIn === 'api-key') return 'Codex is signed in with an API key, not ChatGPT. Run "codex login" in a terminal and sign in with ChatGPT.';
  return null;
}

/** ChatGPT made no picture; the message says what Codex said instead. */
export class NotDrawn extends Error {}

const KINDS = [
  { type: 'image/png', is: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { type: 'image/jpeg', is: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/webp', is: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
];
const PICTURE = /\.(png|jpe?g|webp)$/i;
const MOST_BYTES = 40 * 1024 * 1024;
const RUN = /^[0-9a-f][0-9a-f-]{7,63}$/i;

/** The run Codex's events name: its first event, thread.started. */
export function runOf(out) {
  for (const line of String(out ?? '').split('\n')) {
    try {
      const event = JSON.parse(line);
      if (event?.type === 'thread.started' && typeof event.thread_id === 'string' && RUN.test(event.thread_id)) return event.thread_id;
    } catch { /* not an event */ }
  }
  return null;
}

/** The pictures Codex drew in a run: those in its folder for the run, in the order they were made. */
export async function drawnIn(run, home = codexHome()) {
  if (!RUN.test(String(run ?? ''))) return [];
  const base = await realpath(path.join(home, 'generated_images')).catch(() => null);
  const folder = base ? await realpath(path.join(base, run)).catch(() => null) : null;
  if (!folder || path.dirname(folder) !== base) return [];
  const found = [];
  for (const name of await readdir(folder).catch(() => [])) {
    if (!PICTURE.test(name)) continue;
    const file = path.join(folder, name);
    const info = await stat(file).catch(() => null);
    if (info?.isFile() && info.size <= MOST_BYTES) found.push({ file, at: info.mtimeMs });
  }
  const pictures = [];
  for (const { file } of found.sort((a, b) => a.at - b.at)) {
    const bytes = await readFile(file);
    const kind = KINDS.find((k) => k.is(bytes));
    if (kind) pictures.push({ bytes, contentType: kind.type });
  }
  return pictures;
}

/**
 * Asks Codex to draw, showing it `pictures` ({ bytes, mediaType }) in order;
 * resolves with what it drew in that run, at least one picture.
 */
export async function drawWithCodex(here, prompt, pictures = [], { signal = null, timeoutMs = 6 * 60_000, home = codexHome() } = {}) {
  let out = '';
  let answer = '';
  try {
    // Its events can carry what it drew, so they may run long; the answer is still only words.
    answer = await runTool('codex', here, prompt, {
      reach: 'draw', pictures, signal, timeoutMs, maxOutputBytes: 64 * 1024 * 1024, onOutput: (text) => { out = text; },
    });
  } catch (error) {
    // Drawn but answered with nothing: the pictures are still in the run's folder.
    if (error?.code !== 'empty') throw error;
  }
  const drawn = await drawnIn(runOf(out), home);
  if (drawn.length) return drawn;
  const said = String(answer).trim().replace(/\s+/g, ' ').slice(0, 200);
  throw new NotDrawn(`ChatGPT did not make the picture${said ? `; Codex said: "${said}"` : ''}. Try again.`);
}

/** The shape to ask for, from the size a picture service would have been asked for. */
const shapeOf = ({ width, height } = {}) => {
  const ratio = width && height ? width / height : 1;
  if (ratio > 1.15) return 'Landscape, wider than tall (about 3:2)';
  if (ratio < 0.87) return 'Portrait, taller than wide (about 2:3)';
  return 'Square';
};

/** What Codex is asked when it is the universe's picture service: one picture, from the words a picture service gets. */
export function pictureRequest({ positive, negative = '', options = {} }) {
  return [
    'Use your image generation tool to draw one picture.',
    `${shapeOf(options)}.`,
    `The picture: ${String(positive).trim()}`,
    ...(String(negative).trim() ? [`Leave out: ${String(negative).trim()}.`] : []),
    'Reply with only the full path of the image file you made.',
  ].join(' ');
}
