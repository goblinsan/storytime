/**
 * A picture's depth, for Inspiration (docs/story-shaping-intent.md,
 * "Inspiration"), drawn by the author's own ChatGPT through Codex, their
 * agent: "I'm curious if contesora could ask my chatgpt to create the image
 * separation it needs to be clean" (2026-10-19). Setting the subject apart on
 * its own (a mask from BiRefNet, then from macOS) left a smudge where it had
 * been, and a subject sliding off what it sat on. This asks for two pictures,
 * one after the other:
 *
 * - the outline of what is near: black and white, white over the subject and
 *   whatever it stands, sits or leans on, and anything else as close;
 * - the far scene: the picture with what the outline marks taken out and the
 *   scene behind it painted in, the outline attached so the two agree.
 *
 * The near layer is the picture's own pixels inside the outline, made in the
 * browser (src/editorial/drift.ts); the far layer is the painting.
 *
 * Codex draws with its image tool and nothing else (runner/boundary.js,
 * CODEX_DRAW). It keeps what it draws in a folder of its own and answers with
 * the file's path; only a picture in that folder, made during the run, is
 * taken, so an answer naming any other file is refused.
 */
import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { discover, runTool } from '../runner/boundary.js';
import { currentRoute } from './agentRoute.js';
import { agentArgs, agentCommand, agentEnabled } from './canonAgent.js';
import { deskAgent } from './deskAgent.js';
import { isDesk } from './profile.js';

/** What the gallery says when the agent cannot draw. */
export const NEEDS_CHATGPT = 'Giving a picture depth needs ChatGPT: choose Codex as your agent in Desk settings.';

/** The two requests, as they were proven by hand (2026-10-19, the lamp-sky over the warrens: the outline in 57s, the far scene in 45s). */
export const OUTLINE_PROMPT = 'Use your image generation tool to make a black-and-white mask of the attached picture, at exactly its size and framing: '
  + 'pure white where the near foreground is (the main subject together with anything it stands, sits or leans on, and anything else as close to the viewer), '
  + 'and pure black everywhere else (the far scene). Follow the outlines closely, thin parts included. No gray, no shading, no other content. '
  + 'Reply with only the full path of the image file you made.';
export const FAR_PROMPT = 'Use your image generation tool to edit the first attached picture. The second attached picture is a mask: '
  + 'remove from the first picture exactly what its white part marks (the near foreground), and paint in what lies behind it, '
  + 'continuing the far scene out to every edge so it is an open view with nothing near in front. '
  + 'Keep everything the black part marks exactly as it is: the same framing, the same size and shape, the same painted style and light. '
  + 'Reply with only the full path of the image file you made.';

/** Where Codex keeps its own things, the pictures it draws among them. */
export const codexHome = () => process.env.CODEX_HOME || path.join(homedir(), '.codex');

/**
 * The agent that can draw, when it is Codex on this computer: the one chosen
 * in Desk, or the workstation's agent command. Null for any other agent, and
 * where agents answer on someone's runner.
 */
export async function drawer() {
  if (isDesk()) {
    const agent = deskAgent();
    return agent?.name === 'codex' ? { path: agent.path, model: agent.model ?? undefined } : null;
  }
  if (currentRoute()?.remote || !agentEnabled()) return null;
  const [bin, args] = agentArgs(agentCommand());
  if (path.basename(bin ?? '') !== 'codex') return null;
  const found = path.isAbsolute(bin) ? bin : await discover('codex');
  const flagged = args.indexOf('--model');
  return found ? { path: found, model: flagged >= 0 ? args[flagged + 1] : undefined } : null;
}

/** What the gallery offers: depth through ChatGPT, word that it needs ChatGPT, or nothing where no agent answers here. */
export async function depthOffer() {
  if (await drawer()) return 'chatgpt';
  if (isDesk()) return 'needs-chatgpt';
  return !currentRoute()?.remote && agentEnabled() ? 'needs-chatgpt' : null;
}

/** ChatGPT made no picture that can be used; the message says what Codex said instead. */
export class NotDrawn extends Error {}

const KINDS = [
  { type: 'image/png', is: (b) => b.length > 8 && b.readUInt32BE(0) === 0x89504e47 },
  { type: 'image/jpeg', is: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: 'image/webp', is: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
];
const PICTURE = /\.(png|jpe?g|webp)$/i;
const MOST_BYTES = 40 * 1024 * 1024;
// A file's time can trail the clock that started the run by a moment.
const SLACK_MS = 2_000;
const HOUR_MS = 60 * 60_000;

const drawnFolder = (home) => realpath(path.join(home, 'generated_images')).catch(() => null);

/**
 * The pictures in Codex's folder of drawn pictures before a run, so only what
 * the run adds is taken (a picture drawn a moment before, the outline when the
 * far scene is asked for, is not). Only folders touched in the last hour are
 * read; anything older is too old to pass for new anyway.
 */
export async function drawnSoFar(home = codexHome(), now = Date.now()) {
  const folder = await drawnFolder(home);
  const seen = new Set();
  if (!folder) return seen;
  for (const dir of await readdir(folder).catch(() => [])) {
    const within = path.join(folder, dir);
    const info = await stat(within).catch(() => null);
    if (!info?.isDirectory() || info.mtimeMs < now - HOUR_MS) continue;
    for (const name of await readdir(within).catch(() => [])) seen.add(path.join(within, name));
  }
  return seen;
}

/** The files an answer names: the whole answer, or any path in it ending in a picture's name. */
function namedIn(answer) {
  const plain = (text) => text.trim().replace(/^[`'"<]+|[`'">.]+$/g, '').replace(/^file:\/\//, '');
  const found = [plain(answer), ...[...answer.matchAll(/(?:~|\/)[^\s'"`<>()[\]]*?\.(?:png|jpe?g|webp)\b/gi)].map((m) => m[0])];
  return found.filter((f) => PICTURE.test(f)).map((f) => (f.startsWith('~/') ? path.join(homedir(), f.slice(2)) : f));
}

/**
 * The picture Codex says it made: a file in its folder of drawn pictures, made
 * since `since` and not there `before`, that is a picture. When the answer
 * names none, the one picture the run added there, if it added exactly one.
 */
export async function drawnPicture(answer, { home = codexHome(), since, before = new Set() }) {
  const folder = await drawnFolder(home);
  const fresh = async (file) => {
    if (!folder) return null;
    try {
      const real = await realpath(file);
      if (!real.startsWith(`${folder}${path.sep}`) || !PICTURE.test(real) || before.has(real)) return null;
      const info = await stat(real);
      return info.isFile() && info.size <= MOST_BYTES && info.mtimeMs >= since - SLACK_MS ? real : null;
    } catch { return null; }
  };
  let file = null;
  for (const candidate of namedIn(String(answer ?? ''))) {
    file = await fresh(candidate);
    if (file) break;
  }
  if (!file && folder) {
    const made = [];
    for (const dir of await readdir(folder).catch(() => [])) {
      const within = path.join(folder, dir);
      const info = await stat(within).catch(() => null);
      if (!info?.isDirectory() || info.mtimeMs < since - SLACK_MS) continue;
      for (const name of await readdir(within).catch(() => [])) {
        const ok = await fresh(path.join(within, name));
        if (ok) made.push(ok);
      }
    }
    if (made.length === 1) [file] = made;
  }
  const said = String(answer ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);
  if (!file) throw new NotDrawn(`ChatGPT did not make the picture${said ? `; Codex said: "${said}"` : ''}. Try again.`);
  const bytes = await readFile(file);
  const kind = KINDS.find((k) => k.is(bytes));
  if (!kind) throw new NotDrawn('What ChatGPT made is not a picture this can read. Try again.');
  return { bytes, contentType: kind.type };
}

/** Asks Codex for one picture, showing it `pictures` ({ bytes, mediaType }) in order; resolves with the picture it made. */
export async function draw(who, prompt, pictures, { signal = null, timeoutMs = 6 * 60_000, home = codexHome() } = {}) {
  const since = Date.now();
  const before = await drawnSoFar(home, since);
  let answer = '';
  try {
    answer = await runTool('codex', { path: who.path }, prompt, { reach: 'draw', model: who.model, pictures, signal, timeoutMs });
  } catch (error) {
    // Drawn but answered with nothing: the picture may still be there.
    if (error?.code !== 'empty') throw error;
  }
  return drawnPicture(answer, { home, since, before });
}
