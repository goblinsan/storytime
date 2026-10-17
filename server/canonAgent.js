/**
 * Answering a canon request, wherever the answering happens.
 *
 * The button files a request; something has to write a draft against it. That
 * something used to be a second process the owner had to remember to start,
 * which is a poor answer to "I clicked the button and nothing happened". The
 * server can do it itself, and the standalone script imports the same code so
 * there is one definition of what an answer is allowed to be.
 *
 * WHAT AN ANSWER MAY DO
 * Write a draft. Never a character. Everything produced here lands as "Drafted,
 * not yet canon" and is admitted by a person or not at all, so the worst case
 * of a bad answer is something to reject rather than something to find in the
 * canon later.
 *
 * And only the fields that were asked for. An answer carrying an extra key is
 * refused rather than trimmed, because trimming would make a draft that quietly
 * rewrites something already written look like a draft that behaved.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { env } from './env.js';
import { isDesk, isPublic, localAgentDefault } from './profile.js';
import { deskAgentLabel as deskLabel } from './deskAgent.js';
import { SIGNED_OUT, failureWords, withPictures } from '../runner/boundary.js';
import { currentRoute } from './agentRoute.js';

export const CANON_REQUEST = 'character_canon_request';

/** What each field is for, in the words the record uses. */
export const FIELD_NOTES = {
  role: 'a few words, as they read under the name in a cast list: what this person is in the story -- a job, a standing, a pair of words. Not a sentence',
  background: 'where they came from and what happened to them',
  description: 'how they carry themselves: manner, presence, the impression they leave -- not what they look like, which is `appearance`',
  appearance: 'the physical facts, listed -- build, face, hair, dress, what they carry',
  motivation: 'what they are trying to get, in their own terms',
  tendencies: 'how they behave under pressure, not their virtues',
  traits: 'a few words each',
  coreSkills: 'what they are good at',
  specialAbilities: 'anything they can do that others cannot',
  notableMoments: 'one line per moment',
};

export const LIST_FIELDS = new Set(['traits', 'coreSkills', 'specialAbilities', 'notableMoments']);

const asText = (value) => {
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'string') return value.trim();
  if (value === null || value === undefined) return '';
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.join(', ') : String(value);
  } catch { return String(value); }
};

/**
 * Everything the answer must be true to, and nothing it has to guess.
 *
 * A field that is empty is written. A field that already says something is
 * revised, and the current text is put in front of the agent so it is editing
 * rather than replacing from memory -- and told to leave it alone if it is
 * already right, because a collaborator that must change something will change
 * something whether or not it is an improvement.
 */
export function buildPrompt({
  character, ties, fields, present, previous, note, direction, brief,
}) {
  const asked = fields.filter((f) => FIELD_NOTES[f]);
  const shape = asked.map((f, i) => {
    const example = LIST_FIELDS.has(f) ? '["...", "..."]' : '"..."';
    return `  "${f}": ${example}${i < asked.length - 1 ? ',' : ''}   // ${FIELD_NOTES[f]}`;
  });
  const existing = asked
    .map((f) => [f, asText(character[f])])
    .filter(([, value]) => value);
  const active = character.activeTimeframeOpen
    ? `${character.activeTimeframeStart} onward (unending)`
    : `${character.activeTimeframeStart} to ${character.activeTimeframeEnd}`;

  return {
    asked,
    prompt: [
      'You are writing canon for an existing universe. Match what is already',
      'recorded; do not contradict it, and do not invent events that would need',
      'other records to change.',
      '',
      // The universe's own instructions. These were written on a page that told
      // its author "everything here is read by an agent before it writes
      // anything", and for the agent that actually writes records it was not
      // true: the guardrails reached the survey and the direction proposal and
      // never the thing they were written to constrain.
      ...(direction?.persistentGoal?.trim() ? [
        `WHAT THIS UNIVERSE IS FOR: ${direction.persistentGoal.trim()}`,
        '',
      ] : []),
      ...(direction?.guardrails?.length ? [
        'YOU ARE HELD TO THESE. They are not preferences:',
        ...direction.guardrails.map((rule) => `  - ${rule}`),
        '',
        'If a field you were asked for cannot be written without breaking one of',
        'these, return that field unchanged rather than breaking it.',
        '',
      ] : []),
      `CHARACTER: ${character.name}`,
      `ROLE: ${character.role || '(none recorded)'}`,
      `ACTIVE: ${active}`,
      `BASED AT: ${character.location || '(none recorded)'}`,
      `RELATIONSHIPS: ${ties.join('; ') || '(none recorded)'}`,
      // Without this it invents intervals. Asked to revise Malakor's
      // motivation it wrote "eleven years dead and repeating" about a wife
      // murdered in 348, in a story set around 624.
      ...(present ? [`THE STORY'S PRESENT: year ${present}. Do not invent`
        + ' intervals between events; work them out from the years you are given,'
        + ' or leave them unstated.'] : []),
      '',
      'WHAT IS ALREADY WRITTEN:',
      String(character.background ?? '(nothing)').replace(/\s+/g, ' '),
      '',
      ...(existing.length ? [
        'SOME OF THESE ARE ALREADY WRITTEN. Improve them: sharpen the language,',
        'make them specific to this character rather than to anybody in this',
        'role, and keep anything that is already good. If a field is already',
        'right, return it unchanged -- do not change it to prove you read it.',
        '',
        ...existing.map(([f, value]) => `CURRENT ${f}: ${value}`),
        '',
      ] : []),
      // What the author asked for when they created this. It is not a
      // revision note -- there is nothing to revise yet -- it is the reason
      // the record exists, and it outranks the model's own instincts about
      // what a thing of this kind is usually like.
      ...(brief?.trim() ? [
        'WHAT THE AUTHOR ASKED FOR WHEN THEY CREATED THIS. Hold to it:',
        brief.trim(),
        '',
      ] : []),
      // A revision, not another attempt from scratch. Without the last try and
      // what was wrong with it, "ask for a revision" is just asking again and
      // hoping, and the same objection comes back a second time.
      ...(previous && note ? [
        'YOU ALREADY PROPOSED THIS, AND IT WAS SENT BACK:',
        ...Object.entries(previous).map(([f, v]) => `  ${f}: ${asText(v)}`),
        '',
        `WHAT THEY SAID: ${note}`,
        '',
        'Answer that. Change what they objected to; keep what they did not.',
        '',
      ] : []),
      'Return every one of these fields, in the voice of the history above:',
      '{',
      shape.join('\n'),
      '}',
      '',
      'Reply with that JSON object and nothing else: no prose before or after, no',
      'code fence. Every key above must be present and no others. Keep each value',
      'short -- a sentence or two of prose, three or four entries in a list.',
    ].join('\n'),
  };
}

/**
 * The JSON object in the reply, whatever prose came with it.
 *
 * This used to take the last `{` and the last `}`, which reads every object in
 * the reply as flat: the moment an answer nests one object inside another --
 * a list of findings, say -- the last `{` is the last CHILD's brace, and the
 * slice from there to the end is not JSON at all. It worked only because the
 * two answers that existed had no nested objects in them.
 *
 * So find a real object instead: an opening brace, and the brace that closes
 * it, counting depth and skipping anything inside a string. Candidates are
 * tried in order, so a `{` that turns up in a sentence before the JSON costs
 * one failed parse rather than the whole answer.
 */
export function extractJson(text) {
  const trimmed = String(text).replace(/```(?:json)?/g, '').trim();

  for (let start = trimmed.indexOf('{'); start !== -1; start = trimmed.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < trimmed.length; i += 1) {
      const ch = trimmed[i];

      if (inString) {
        // A backslash escapes the next character, including a quote -- and an
        // escaped backslash escapes nothing, hence the toggle.
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }

      if (ch === '"') inString = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          try {
            return JSON.parse(trimmed.slice(start, i + 1));
          } catch {
            // Balanced but not valid JSON: prose in braces, most likely. Try
            // the next opening brace rather than giving up on the reply.
            break;
          }
        }
      }
    }
  }

  throw new Error('no JSON object in the reply');
}

/** Refuses anything that is not exactly what was asked for, in the right shape. */
export function checkAnswer(proposed, asked) {
  const wanted = new Set(asked);
  const stray = Object.keys(proposed).filter((k) => !wanted.has(k));
  if (stray.length) throw new Error(`answered with ${stray.join(', ')}, which was not asked for`);
  const missing = asked.filter((k) => proposed[k] === undefined);
  if (missing.length) throw new Error(`did not answer ${missing.join(', ')}`);
  for (const field of asked) {
    const wantList = LIST_FIELDS.has(field);
    if (wantList !== Array.isArray(proposed[field])) {
      throw new Error(`${field} should be ${wantList ? 'a list' : 'text'}`);
    }
  }
  return proposed;
}

/**
 * One agent run. The prompt goes in on stdin, so the command can be anything
 * that reads it and prints a JSON object -- another model, another harness, a
 * stub. "Reaches an agent" should not mean "reaches this one".
 */
/**
 * The command an agent run shells out to, and what it says about the model.
 *
 * There is no model setting: the command IS the setting. `claude -p` with no
 * `--model` takes whatever the CLI defaults to for the signed-in account, so
 * the answer to "which model wrote this" was "whichever one that was, at the
 * time". Naming it here lets a draft record what answered it.
 */
export const agentCommand = () => env('CANON_AGENT_COMMAND') || 'claude -p';

/** The model the command names, or what it falls back to when it names none. */
export function agentModel(command = agentCommand()) {
  // In Desk the author's chosen agent answers, whatever the command says.
  if (isDesk() && env('DESK_AGENT')) return deskLabel();
  const flagged = command.match(/--model[ =]+("[^"]+"|'[^']+'|\S+)/);
  return flagged ? flagged[1].replace(/^['"]|['"]$/g, '') : 'the CLI default';
}

/** What the author calls the agent that answers, in words they know: "Claude Code", "Codex". */
export function agentLabel(command = agentCommand()) {
  if (isDesk() && env('DESK_AGENT')) return (deskLabel() ?? '').replace(/\s*\([^)]*\)$/, '') || 'The agent';
  return { claude: 'Claude Code', codex: 'Codex' }[path.basename(agentArgs(command)[0] ?? '')] ?? 'The agent';
}

/**
 * How Claude Code is started when it answers for Contesora.
 *
 * With its full toolset, so it can pull what a question needs -- a chapter's
 * prose, the dossier, the canon -- rather than being limited to what the
 * prompt happened to include. And with permission prompts bypassed, because
 * `claude -p` has nobody to answer them: in the default mode every command it
 * tried stalled and it asked the author to approve something they could not
 * reach. A command that sets its own `--permission-mode` keeps it.
 */
const CLAUDE_FLAGS = [
  ['--permission-mode', 'bypassPermissions'],
];

export function agentArgs(command = agentCommand()) {
  const [bin, ...rest] = command.split(' ').filter(Boolean);
  if (path.basename(bin ?? '') !== 'claude') return [bin, rest];
  const added = CLAUDE_FLAGS.filter(([flag]) => !rest.includes(flag)).flat();
  return [bin, [...rest, ...added]];
}

/**
 * How long one agent run may take before it is stopped.
 *
 * With its tools the agent pulls what a question needs -- every chapter of a
 * work, the dossier, the canon -- and a real review of five chapters runs past
 * two and a half minutes. The old 150-second limit killed it seconds before it
 * answered. `CONTESORA_AGENT_TIMEOUT_MS` overrides.
 */
export const agentTimeoutMs = () => Number(env('AGENT_TIMEOUT_MS')) || 15 * 60_000;

/**
 * The agent's name, from its command, for the things only some agents can be
 * given (pictures).
 */
const agentName = (bin) => path.basename(bin ?? '');

/** Stops a child when whoever asked stops waiting; returns how to let go of the signal. */
function stopWith(signal, child, fail) {
  if (!signal) return () => {};
  const abort = () => { child.kill('SIGTERM'); fail(new Error('the agent was stopped before it answered')); };
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  return () => signal.removeEventListener('abort', abort);
}

const NOT_SIGNED_IN = 'the agent is not signed in, or its sign-in has expired. Sign in again in a terminal: `claude auth login`, or `codex login` for Codex.';

export function runAgent(prompt, { command = agentCommand(), timeoutMs = agentTimeoutMs(), pictures = [], signal = null } = {}) {
  // Work that belongs to someone's runner goes to that runner, with the same
  // prompt; the answer comes back here and is handled exactly as a local one.
  const route = currentRoute();
  // Loaded on demand: the runner needs the database, and this module is used without one.
  if (route?.remote) return import('./runner.js').then(({ remoteAgent }) => remoteAgent(prompt, route));
  // In Contesora Desk the agent is the one the author chose, at the reach they chose (server/deskAgent.js).
  if (isDesk()) return import('./deskAgent.js').then(({ runDeskAgent }) => runDeskAgent(prompt, { timeoutMs, pictures, signal }));
  if (pictures.length) return runShowingPictures(prompt, { command, timeoutMs, pictures, signal });
  return new Promise((resolve, reject) => {
    const [bin, args] = agentArgs(command);
    const child = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`\`${command}\` timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    const letGo = stopWith(signal, child, (e) => { clearTimeout(timer); reject(e); });
    child.stdin.on('error', () => { /* the child may exit before reading */ });
    child.stdin.end(prompt);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`could not run \`${bin}\`: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      letGo();
      if (code === 0) { resolve(out); return; }
      const said = `${out}${err}`.trim();
      // The commonest failure, and it exits 1 saying nothing on stderr.
      if (SIGNED_OUT.test(said)) {
        reject(new Error(NOT_SIGNED_IN));
        return;
      }
      reject(new Error(`\`${command}\` exited ${code}${said ? `: ${said.slice(0, 300)}` : ' with no output'}`));
    });
  });
}

/**
 * The workstation's agent, shown pictures: written to a folder of their own for
 * the run, handed over as the agent takes them (runner/boundary.js
 * withPictures), and removed afterwards.
 */
async function runShowingPictures(prompt, { command, timeoutMs, pictures, signal = null }) {
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const folder = await mkdtemp(path.join(tmpdir(), 'contesora-pictures-'));
  try {
    const shown = [];
    for (const [i, picture] of pictures.entries()) {
      const file = path.join(folder, `picture-${i + 1}.${/png/.test(picture.mediaType) ? 'png' : /webp/.test(picture.mediaType) ? 'webp' : 'jpg'}`);
      await writeFile(file, picture.bytes);
      shown.push({ ...picture, path: file });
    }
    const [bin, args] = agentArgs(command);
    const run = withPictures(agentName(bin), args, prompt, shown);
    return await new Promise((resolve, reject) => {
      const child = spawn(bin, run.args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`\`${command}\` timed out after ${Math.round(timeoutMs / 1000)}s`)); }, timeoutMs);
      const letGo = stopWith(signal, child, (e) => { clearTimeout(timer); reject(e); });
      child.stdin.on('error', () => { /* the child may exit before reading */ });
      child.stdin.end(run.input);
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', (e) => { clearTimeout(timer); reject(new Error(`could not run \`${bin}\`: ${e.message}`)); });
      child.on('close', (code) => {
        clearTimeout(timer);
        letGo();
        if (code !== 0) {
          const said = failureWords(out, err, run.args.includes('stream-json'));
          reject(new Error(SIGNED_OUT.test(said) ? NOT_SIGNED_IN : `\`${command}\` exited ${code}: ${said.slice(0, 300) || 'no output'}`));
          return;
        }
        try { resolve(run.read(out)); } catch (error) { reject(error); }
      });
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** On unless it is turned off, so the button works without a second process. */
export const agentEnabled = () => Boolean(currentRoute()?.remote) || (!isPublic() && (env('CANON_AGENT') ?? localAgentDefault()).toLowerCase() !== 'off');
