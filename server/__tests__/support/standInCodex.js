/**
 * A stand-in Codex that draws as the real one does (server/codexDraw.js): it
 * answers `codex login status`, prints its run as its first JSON event, and
 * writes what it draws into CODEX_HOME/generated_images/<run>/, answering
 * with the file's path. It records what it was given, and misbehaves on
 * request: a `mode` file beside it ("refuse", "far-fails", "elsewhere",
 * "other-run", "silent", "slow", "slower") and a `signin` file ("chatgpt",
 * "api-key", "signed-out").
 *
 * It draws the outline when asked for a mask, the far scene when asked to edit
 * a picture, and DRAWN otherwise. Never the real Codex: a test that reached it
 * would spend the operator's ChatGPT pictures.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
export const OUTLINE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGP4DwABAQEAG7buVgAAAABJRU5ErkJggg==', 'base64');
export const FAR = Buffer.concat([PNG, Buffer.from('the far scene')]);
export const DRAWN = Buffer.concat([PNG, Buffer.from('a picture of its own')]);

const source = () => `#!${process.execPath}
const fs = require('fs');
const path = require('path');
const here = path.dirname(process.argv[1]);
const argv = process.argv.slice(2);
const read = (name, fallback) => (fs.existsSync(path.join(here, name)) ? fs.readFileSync(path.join(here, name), 'utf8').trim() : fallback);
if (argv[0] === 'login' && argv[1] === 'status') {
  const signin = read('signin', 'chatgpt');
  if (signin === 'signed-out') { process.stderr.write('Not logged in\\n'); process.exit(1); }
  process.stdout.write(signin === 'api-key' ? 'Logged in using an API key - sk-stand-in\\n' : 'Logged in using ChatGPT\\n');
  process.exit(0);
}
let prompt = '';
process.stdin.on('data', (c) => { prompt += c; }).on('end', () => {
  fs.appendFileSync(path.join(here, 'log.jsonl'), JSON.stringify({ argv, prompt }) + '\\n');
  const mode = read('mode', 'ok');
  const answer = (text) => fs.writeFileSync(argv[argv.indexOf('-o') + 1], text);
  const run = '019a' + Date.now().toString(16) + '-' + Math.random().toString(16).slice(2, 10);
  if (argv.includes('--json')) process.stdout.write(JSON.stringify({ type: 'thread.started', thread_id: run }) + '\\n' + JSON.stringify({ type: 'turn.started' }) + '\\n');
  if (mode === 'refuse') return answer('I cannot edit this picture.');
  if (mode === 'far-fails' && /edit the first attached picture/.test(prompt)) return answer('I cannot paint that.');
  const picture = /mask of the attached picture/.test(prompt) ? ${JSON.stringify(OUTLINE.toString('base64'))}
    : /edit the first attached picture/.test(prompt) ? ${JSON.stringify(FAR.toString('base64'))} : ${JSON.stringify(DRAWN.toString('base64'))};
  const put = (folder) => {
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'exec-' + Math.random().toString(16).slice(2) + '.png');
    fs.writeFileSync(file, Buffer.from(picture, 'base64'));
    return file;
  };
  if (mode === 'elsewhere') return answer(put(path.join(here, 'elsewhere')));
  if (mode === 'other-run') return answer(put(path.join(process.env.CODEX_HOME, 'generated_images', '019a00000000-someone-else')));
  const file = put(path.join(process.env.CODEX_HOME, 'generated_images', run));
  const done = () => answer(mode === 'silent' ? '' : file);
  if (mode === 'slow') return setTimeout(done, 800);
  if (mode === 'slower') return setTimeout(done, 3000);
  return done();
});
`;

/** A stand-in Codex at dir/codex, signed in as `signin`. */
export function standInCodex(dir, { signin = 'chatgpt' } = {}) {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'codex');
  writeFileSync(file, source());
  chmodSync(file, 0o755);
  writeFileSync(path.join(dir, 'signin'), signin);
  writeFileSync(path.join(dir, 'log.jsonl'), '');
  return {
    path: file,
    behave: (mode) => writeFileSync(path.join(dir, 'mode'), mode),
    forget: () => writeFileSync(path.join(dir, 'log.jsonl'), ''),
    runs: () => (existsSync(path.join(dir, 'log.jsonl')) ? readFileSync(path.join(dir, 'log.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []),
  };
}
