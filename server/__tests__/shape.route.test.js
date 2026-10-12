/**
 * Shape (docs/story-shaping-intent.md): a story's shape read from what is
 * recorded, a conversation with a stand-in agent that may come back with
 * options, and taking an option where it belongs, undoably.
 */
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readShapeAnswer } from '../shapeAgent.js';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const heard = path.join(os.tmpdir(), `shape-heard-${process.pid}.txt`);
const reply = path.join(os.tmpdir(), `shape-reply-${process.pid}.txt`);
const stub = path.join(os.tmpdir(), `shape-stub-${process.pid}.sh`);
writeFileSync(stub, `#!/bin/sh\ncat > "${heard}"\ncat "${reply}"\n`);
chmodSync(stub, 0o755);

let db; let app; let U; let other; let story; let telling; let arc; let act; let part; let foreignAct;

beforeAll(async () => {
  db = await import('../db.js');
  await db.migrate();
  app = (await import('../app.js')).default;
  const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
  U = (await post('stories', { title: 'Shape tests' })).id;
  other = (await post('stories', { title: 'Shape tests, elsewhere' })).id;
  arc = (await post('arcs', { projectId: U, arcNumber: 1, title: 'The Ghost Signal' })).id;
  await post('arcs', { projectId: U, arcNumber: 2, title: 'Safe Harbor' });
  act = (await post(`arcs/${arc}/acts`, { title: 'Entanglement', summary: 'He cannot leave.' })).id;
  const foreignArc = (await post('arcs', { projectId: other, title: 'Not this one' })).id;
  foreignAct = (await post(`arcs/${foreignArc}/acts`, { title: 'Elsewhere' })).id;
  story = (await post('derivatives', { projectId: U, type: 'story', title: 'The Harrowed Veil', arcId: arc })).id;
  await request(app).patch(`/api/derivatives/surface/${story}`).send({ arcId: arc });
  telling = (await post('derivatives', { projectId: U, type: 'graphic_novel', title: 'The Harrowed Veil: Graphic novel', adaptedFromId: story })).id;
  part = (await post(`derivatives/surface/${story}/parts`, { title: 'The Carrion Tether', description: 'A drone frigate.', actId: act })).id;
  await request(app).patch(`/api/derivatives/surface/${part}`).send({ content: 'The frigate drifted.' });
  process.env.CONTESORA_CANON_AGENT_COMMAND = stub;
});

afterAll(async () => {
  delete process.env.CONTESORA_CANON_AGENT_COMMAND;
  await db.run('DELETE FROM stories WHERE id IN (?, ?)', U, other);
  await db.close();
  for (const f of [heard, reply, stub]) rmSync(f, { force: true });
});

describe('where the author is', () => {
  it('lists the universe\'s stories with their tellings, its arcs not yet a story, and its dimensions', async () => {
    const { status, body } = await request(app).get(`/api/shape/universe/${U}`);
    expect(status).toBe(200);
    expect(body.universe.title).toBe('Shape tests');
    expect(body.universes.map((u) => u.id)).toContain(other);
    expect(body.stories).toEqual([expect.objectContaining({ id: story, tellings: [expect.objectContaining({ id: telling })] })]);
    expect(body.ideas.map((i) => i.title)).toEqual(['Safe Harbor']);
    expect(body.dimensions).toMatchObject({ characters: 0, places: 0 });
  });

  it('reads one story\'s shape, from any of its tellings', async () => {
    const { body } = await request(app).get(`/api/shape/story/${telling}`);
    expect(body.id).toBe(story);
    expect(body.tellings.map((t) => t.id)).toEqual([story, telling]);
    expect(body.arcs).toEqual([expect.objectContaining({ id: arc, acts: [expect.objectContaining({ id: act, actNumber: 1 })] })]);
    expect(body.outline).toEqual([expect.objectContaining({ id: part, actLabel: 'act 1, Entanglement', proseLength: 20, opening: 'The frigate drifted.' })]);
    expect(body.outline[0].prose).toBeUndefined();
    expect(body.shape).toEqual({ seed: '', premise: '', themes: [] });
  });
});

describe('talking it over', () => {
  it('sends the agent the story and the focus, and returns its options', async () => {
    writeFileSync(reply, JSON.stringify({
      reply: 'Two ways it could turn.',
      options: { title: 'Two turns', for: 'act', targetId: act, items: [{ label: 'He stays', gist: 'for Lyra', text: 'He stays for Lyra.' }, { label: 'He goes', text: 'He leaves.' }] },
    }));
    const { status, body } = await request(app).post('/api/shape/converse').send({
      storyId: story, focus: { kind: 'chapter', id: part }, thread: [{ role: 'author', text: 'Earlier.' }], message: 'Give me options.',
    });
    expect(status).toBe(200);
    expect(body.reply).toBe('Two ways it could turn.');
    expect(body.options).toMatchObject({ title: 'Two turns', for: 'act', targetId: act });
    expect(body.options.items.map((i) => i.label)).toEqual(['He stays', 'He goes']);
    const prompt = readFileSync(heard, 'utf8');
    expect(prompt).toMatch(/THE STORY: The Harrowed Veil/);
    expect(prompt).toMatch(/Act 1, "Entanglement"/);
    expect(prompt).toMatch(/THE AUTHOR IS LOOKING AT: chapter 1, "The Carrion Tether"/);
    expect(prompt).toMatch(/ITS PROSE SO FAR:\nThe frigate drifted\./);
    expect(prompt).toMatch(/Author: Earlier\./);
  });

  it('takes an answer that is not JSON as the reply', () => {
    expect(readShapeAnswer('Just words.')).toEqual({ reply: 'Just words.', options: null });
    expect(readShapeAnswer('{"reply":"Hi","options":{"for":"nonsense","items":[{"text":"x"}]}}').options).toMatchObject({ for: 'none', items: [{ label: 'Option A', text: 'x' }] });
  });
});

describe('taking an option', () => {
  const take = (body) => request(app).post('/api/shape/take').send({ storyId: story, ...body });

  it('keeps the premise and themes with the story, and undoes each in turn', async () => {
    await take({ for: 'premise', text: 'Malakor cuts every tie.' });
    const { body } = await take({ for: 'themes', text: '- Ties as weight\n- What can be saved\nMotif: the corrupted syllable' });
    expect(body.story.shape).toMatchObject({ premise: 'Malakor cuts every tie.', themes: ['Ties as weight', 'What can be saved', 'Motif: the corrupted syllable'] });
    expect(body.story.canUndo).toBe(true);
    expect((await request(app).post('/api/shape/undo').send({ storyId: story })).body.story.shape.themes).toEqual([]);
    expect((await request(app).post('/api/shape/undo').send({ storyId: story })).body.story.shape.premise).toBe('');
    expect((await request(app).post('/api/shape/undo').send({ storyId: story })).status).toBe(409);
  });

  it('writes an act\'s summary and a chapter\'s prose, and puts the prose back on undo', async () => {
    await take({ for: 'act', targetId: act, text: 'He stays for Lyra.' });
    const { body } = await take({ for: 'chapter-prose', targetId: part, text: 'A new opening.' });
    expect(body.story.arcs[0].acts[0].summary).toBe('He stays for Lyra.');
    expect(body.story.outline[0].opening).toBe('A new opening.');
    const undone = (await request(app).post('/api/shape/undo').send({ storyId: story })).body.story;
    expect(undone.outline[0].opening).toBe('The frigate drifted.');
  });

  it('refuses another universe\'s records, and options that are only for talking', async () => {
    expect((await take({ for: 'act', targetId: foreignAct, text: 'No.' })).status).toBe(404);
    expect((await take({ for: 'none', text: 'Just an idea.' })).status).toBe(400);
    expect((await take({ for: 'chapter-prose', text: 'Where?' })).status).toBe(400);
  });
});
