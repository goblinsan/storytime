/**
 * The universe's new view (docs/story-shaping-plan.md, step 1): the tree, a
 * thing in view as it is recorded, and the conversation, with a stand-in agent
 * named codex that records what it was handed, the picture included.
 */
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readViewAnswer } from '../universeViewAgent.js';

const connectionString = process.env.CONTESORA_TEST_DATABASE_URL || process.env.STORYTIME_TEST_DATABASE_URL;
if (!connectionString) throw new Error('CONTESORA_TEST_DATABASE_URL is not set.');
process.env.CONTESORA_DATABASE_URL = connectionString;

const scratch = mkdtempSync(path.join(os.tmpdir(), 'universe-view-'));
const heard = path.join(scratch, 'heard.json');
const reply = path.join(scratch, 'reply.json');
const stub = path.join(scratch, 'codex');
writeFileSync(stub, `#!${process.execPath}
const fs = require('fs');
let prompt = '';
process.stdin.on('data', (c) => { prompt += c; }).on('end', () => {
  const argv = process.argv.slice(2);
  const image = argv.find((a) => a.startsWith('--image='));
  fs.writeFileSync(${JSON.stringify(heard)}, JSON.stringify({ argv, prompt, image, imageThere: image ? fs.existsSync(image.slice(8)) : false }));
  process.stdout.write(fs.readFileSync(${JSON.stringify(reply)}, 'utf8'));
});
`);
chmodSync(stub, 0o755);
const media = path.join(scratch, 'media');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let db; let app; let U; const ids = {};

beforeAll(async () => {
  const { mkdirSync } = await import('node:fs');
  mkdirSync(media);
  writeFileSync(path.join(media, '.contesora-volume'), 'test');
  process.env.CONTESORA_MEDIA_DIR = media;
  db = await import('../db.js');
  await db.migrate();
  app = (await import('../app.js')).default;
  const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
  U = (await post('stories', { title: 'View tests' })).id;
  ids.cluster = (await post('locations', { projectId: U, name: 'Nexus Prime', description: 'A cluster of asteroids.' })).id;
  ids.overlook = (await post('locations', { projectId: U, name: 'Rust-Bazaar Overlook', parentId: ids.cluster })).id;
  await request(app).patch(`/api/locations/${ids.overlook}`).send({ parentId: ids.cluster });
  ids.lyra = (await post('characters', { projectId: U, name: 'Lyra of the Outer Rim', role: 'Refugee child' })).id;
  ids.mara = (await post('characters', { projectId: U, name: 'Mara Sunder', role: 'Convoy navigator' })).id;
  ids.burning = (await post('timeline-events', { projectId: U, title: 'The Burning of the Warrens', description: 'The sky over Nexus Prime went white.' })).id;
  await db.run('UPDATE timeline_events SET location_id = ?, characters = ?::jsonb WHERE id = ?', ids.cluster, JSON.stringify(['Lyra of the Outer Rim']), ids.burning);
  await db.run(`INSERT INTO canon_relationships (id, project_id, source_entity_id, source_entity_type, target_entity_id, target_entity_type, relationship_type, notes)
    VALUES ('tie-view-1', ?, ?, 'character', ?, 'character', 'guardian_of', 'Mara keeps her')`, U, ids.mara, ids.lyra);
  const { keepBytes } = await import('../mediaStore.js');
  const kept = await keepBytes(PNG, 'image/png');
  ids.picture = (await post('media', { projectId: U, url: kept.url, kind: 'reference', title: 'The lamp-sky', subject: { type: 'location', id: ids.cluster }, adopt: true })).id;
  ids.story = (await post('derivatives', { projectId: U, type: 'story', title: 'The Lamp-Counter' })).id;
  ids.telling = (await post('derivatives', { projectId: U, type: 'graphic_novel', title: 'The Lamp-Counter: Graphic novel', adaptedFromId: ids.story })).id;
  ids.ch1 = (await post(`derivatives/surface/${ids.story}/parts`, { title: 'Two hundred and twelve', description: 'Lyra counts.' })).id;
  ids.ch2 = (await post(`derivatives/surface/${ids.story}/parts`, { title: 'The second night' })).id;
  await request(app).patch(`/api/derivatives/surface/${ids.ch1}`).send({ content: 'Lyra counted the lamps over Nexus Prime.' });
  await db.run('UPDATE derivative_works SET metadata = ?::jsonb WHERE id = ?', JSON.stringify({ shape: {
    seed: 'A child counts the lamps.', premise: 'Lyra counts lamps.', decisions: ['A countdown.'], openQuestions: [{ text: 'Does her family know?', raised: '2026-10-16' }],
  } }), ids.story);
  // Shaped like the workstation's Codex command: the prompt on standard input, named by the trailing "-".
  process.env.CONTESORA_CANON_AGENT_COMMAND = `${stub} exec -`;
});

afterAll(async () => {
  delete process.env.CONTESORA_CANON_AGENT_COMMAND;
  delete process.env.CONTESORA_MEDIA_DIR;
  await db.run('DELETE FROM stories WHERE id = ?', U);
  await db.close();
  rmSync(scratch, { recursive: true, force: true });
});

describe('the tree', () => {
  it('has the stories first with their chapters and tellings, then every part of the universe, places nested', async () => {
    const { status, body } = await request(app).get(`/api/universe-view/${U}/tree`);
    expect(status).toBe(200);
    expect(body.stories).toEqual([expect.objectContaining({
      title: 'The Lamp-Counter',
      chapters: [expect.objectContaining({ title: 'Two hundred and twelve' }), expect.objectContaining({ title: 'The second night' })],
      tellings: [expect.objectContaining({ id: ids.telling })],
    })]);
    const group = (kind) => body.groups.find((g) => g.kind === kind);
    expect(body.groups.map((g) => g.label)).toEqual(['Characters', 'Places', 'Maps', 'Timeline', 'Societies', 'Creatures', 'Technologies', 'Pictures']);
    expect(group('place')).toMatchObject({ count: 2, items: [{ name: 'Nexus Prime', children: [{ name: 'Rust-Bazaar Overlook' }] }] });
    expect(group('character').items.map((c) => c.name)).toEqual(['Lyra of the Outer Rim', 'Mara Sunder']);
    expect(group('picture').items).toEqual([expect.objectContaining({ id: ids.picture, name: 'The lamp-sky' })]);
  });
});

describe('a thing in view', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;

  it('shows a place with its pictures, what is written, the places inside, its events and where it is mentioned', async () => {
    const place = await item('place', ids.cluster);
    expect(place).toMatchObject({ kind: 'place', name: 'Nexus Prime', inside: [{ id: ids.overlook }], events: [{ id: ids.burning }] });
    expect(place.pictures.map((p) => p.id)).toEqual([ids.picture]);
    expect(place.written).toEqual(expect.arrayContaining([{ label: 'What it is', value: 'A cluster of asteroids.' }]));
    expect(place.mentionedIn).toEqual([expect.objectContaining({ title: 'The Lamp-Counter', chapters: 1 })]);
  });

  it('shows a character with ties that can be put in view, and its events', async () => {
    const lyra = await item('character', ids.lyra);
    expect(lyra.ties).toEqual([expect.objectContaining({ type: 'guardian_of', other: { kind: 'character', id: ids.mara, name: 'Mara Sunder' } })]);
    expect(lyra.events.map((e) => e.id)).toEqual([ids.burning]);
  });

  it('shows a picture with what it is of, a story with its decisions and open questions, and a chapter with its prose and neighbors', async () => {
    expect(await item('picture', ids.picture)).toMatchObject({ kind: 'picture', name: 'The lamp-sky', subject: { kind: 'place', id: ids.cluster } });
    expect(await item('story', ids.story)).toMatchObject({ seed: 'A child counts the lamps.', decisions: ['A countdown.'], openQuestions: [{ text: 'Does her family know?' }], chapters: [{ id: ids.ch1 }, { id: ids.ch2 }] });
    expect(await item('chapter', ids.ch1)).toMatchObject({ prose: 'Lyra counted the lamps over Nexus Prime.', story: { id: ids.story }, previous: null, next: { id: ids.ch2 } });
  });

  it('refuses something that is not in this universe', async () => {
    expect((await request(app).get(`/api/universe-view/${U}/item/place/nowhere`)).status).toBe(404);
  });
});

describe('the conversation', () => {
  it('hands the agent the picture in view and the records with their ids, and keeps only real sources', async () => {
    writeFileSync(reply, JSON.stringify({
      written: 'Nexus Prime is "a cluster of asteroids."', sources: [{ kind: 'place', id: ids.cluster }, { kind: 'place', id: 'made-up' }],
      new: 'The lamps could be family signals.', options: [], ask: '',
    }));
    const { status, body } = await request(app).post(`/api/universe-view/${U}/converse`).send({
      inView: { kind: 'picture', id: ids.picture }, thread: [{ role: 'author', text: 'Earlier.', about: 'Nexus Prime' }], message: 'What are the lamps?',
    });
    expect(status).toBe(200);
    expect(body).toMatchObject({ written: 'Nexus Prime is "a cluster of asteroids."', new: 'The lamps could be family signals.' });
    expect(body.sources).toEqual([{ kind: 'place', id: ids.cluster, name: 'Nexus Prime' }]);
    const got = JSON.parse(readFileSync(heard, 'utf8'));
    expect(got.imageThere).toBe(true);
    expect(got.argv.at(-1)).toBe('-');
    expect(got.argv.indexOf(got.image)).toBeLessThan(got.argv.length - 1);
    expect(got.prompt).toMatch(/IN VIEW: the picture "The lamp-sky"/);
    expect(got.prompt).toMatch(/The picture is attached/);
    expect(got.prompt).toMatch(new RegExp(`Mara Sunder \\[character:${ids.mara}\\]`));
    expect(got.prompt).toMatch(/Author \(about Nexus Prime\): Earlier\./);
    expect(got.prompt).toMatch(/WHAT IS RECORDED ABOUT WHAT THE PICTURE SHOWS, the place Nexus Prime:\nWhat it is: A cluster of asteroids\./);
    expect(got.prompt).toMatch(/OTHER RECORDS THAT MENTION IT\. Read them before answering/);
    expect(got.prompt).toMatch(new RegExp(`  - the event "The Burning of the Warrens" \\[event:${ids.burning}\\]: The sky over Nexus Prime went white\\.`));
  });

  it('takes an answer that is not the JSON asked for as something new it said', () => {
    expect(readViewAnswer('Just words.')).toEqual({ written: '', sources: [], new: 'Just words.', options: [], ask: '' });
  });
});

it('picture files are gone after the run', () => {
  const got = JSON.parse(readFileSync(heard, 'utf8'));
  expect(existsSync(got.image.slice(8))).toBe(false);
});
