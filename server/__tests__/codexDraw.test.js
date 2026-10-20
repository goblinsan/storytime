/**
 * Drawing with Codex, whatever agent answers (server/codexDraw.js): in Desk,
 * Codex is the one Desk found and says is signed in, read from the file Desk
 * rewrites, so one installed or signed in after the server started is known
 * at once; a run's pictures are the ones in its own folder, and nothing an
 * answer names elsewhere.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { codexHere, codexReady, drawnIn, pictureRequest, runOf } from '../codexDraw.js';
import { PNG } from './support/standInCodex.js';

const scratch = mkdtempSync(path.join(os.tmpdir(), 'codex-draw-'));
const keys = ['CONTESORA_PROFILE', 'CONTESORA_DESK_PICTURES_FILE', 'CONTESORA_DESK_CODEX'];
afterEach(() => { for (const key of keys) delete process.env[key]; });
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe('Codex in Desk', () => {
  it('is the one Desk wrote down, with the sign-in Desk found, read afresh each time', async () => {
    const file = path.join(scratch, 'desk-pictures.json');
    process.env.CONTESORA_PROFILE = 'desk';
    process.env.CONTESORA_DESK_PICTURES_FILE = file;
    writeFileSync(file, JSON.stringify({ codex: null }));
    expect(await codexHere()).toBeNull();
    // Installed and signed in while Desk was open: Desk rewrites the file, and the server knows at once.
    writeFileSync(file, JSON.stringify({ kind: 'codex', codex: { path: '/opt/stand-in/codex', signIn: 'chatgpt' } }));
    expect(await codexReady()).toEqual({ here: { path: '/opt/stand-in/codex' }, signIn: 'chatgpt' });
    writeFileSync(file, JSON.stringify({ codex: { path: '/opt/stand-in/codex', signIn: 'signed-out', checkedAt: Date.now() } }));
    expect((await codexReady()).signIn).toBe('signed-out');
    // A "not signed in" an hour old is asked of Codex again here (this stand-in path has no Codex, so it cannot tell).
    writeFileSync(file, JSON.stringify({ codex: { path: '/opt/stand-in/codex', signIn: 'signed-out', checkedAt: Date.now() - 3_600_000 } }));
    expect((await codexReady()).signIn).toBe('unknown');
  });
});

describe('a run and its pictures', () => {
  it('names its run in its first event, and only a run id counts', () => {
    expect(runOf('{"type":"thread.started","thread_id":"019a1f2e-77aa-7e10-9b0c-123456789abc"}\n{"type":"turn.started"}')).toBe('019a1f2e-77aa-7e10-9b0c-123456789abc');
    expect(runOf('{"type":"thread.started","thread_id":"../../etc"}')).toBeNull();
    expect(runOf('not json')).toBeNull();
  });

  it('reads only the pictures in the run\'s own folder, oldest first', async () => {
    const home = path.join(scratch, 'home');
    const run = '019a0000-aaaa';
    mkdirSync(path.join(home, 'generated_images', run), { recursive: true });
    mkdirSync(path.join(home, 'generated_images', '019a0000-bbbb'), { recursive: true });
    writeFileSync(path.join(home, 'generated_images', run, 'exec-1.png'), PNG);
    writeFileSync(path.join(home, 'generated_images', run, 'notes.txt'), 'not a picture');
    writeFileSync(path.join(home, 'generated_images', '019a0000-bbbb', 'exec-2.png'), PNG);
    const drawn = await drawnIn(run, home);
    expect(drawn).toHaveLength(1);
    expect(drawn[0].contentType).toBe('image/png');
    expect(await drawnIn('..', home)).toEqual([]);
    expect(await drawnIn(null, home)).toEqual([]);
  });

  it('asks for one picture, in the shape the request wanted, with what to leave out', () => {
    const asked = pictureRequest({ positive: 'a lighthouse at dusk', negative: 'text', options: { width: 832, height: 1216 } });
    expect(asked).toBe('Use your image generation tool to draw one picture. Portrait, taller than wide (about 2:3). The picture: a lighthouse at dusk Leave out: text. Reply with only the full path of the image file you made.');
  });
});
