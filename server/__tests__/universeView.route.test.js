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
/** The picture file the agent was handed, to check it is gone once the run is over. */
let shownFile = null;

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
    // No part for maps: a place shows its own, and the universe's own is where Places opens. Creatures sit
    // beside the places they are found in; the last four are Culture (see the sections test below).
    expect(body.groups.map((g) => g.label)).toEqual(['Characters', 'Places', 'Creatures', 'Timeline', 'Pictures', 'Societies', 'Religions', 'Politics', 'Technologies']);
    expect(body.universeMap).toBeNull();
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
  it('finds the records that call a character by a short first name, with where those people turn up', async () => {
    const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
    const taruc = (await post('characters', { projectId: U, name: 'Taruc', role: 'Scrapyard Mechanic & Lyra\'s Brother', background: 'Lyra\'s older brother, thrown with her into the same wreck.' })).id;
    await request(app).patch(`/api/derivatives/surface/${ids.ch2}`).send({ content: 'Taruc kept the relay running.' });
    writeFileSync(reply, JSON.stringify({ written: 'Taruc is recorded as her older brother.', sources: [{ kind: 'character', id: taruc }], new: '', options: [], ask: '' }));
    const { status, body } = await request(app).post(`/api/universe-view/${U}/converse`).send({
      inView: { kind: 'character', id: ids.lyra }, thread: [], message: 'What happened to her older brother?',
    });
    expect(status).toBe(200);
    expect(body.sources).toEqual([{ kind: 'character', id: taruc, name: 'Taruc' }]);
    const got = JSON.parse(readFileSync(heard, 'utf8'));
    expect(got.prompt).toMatch(new RegExp(`Taruc \\(Scrapyard Mechanic & Lyra's Brother\\) \\[character:${taruc}\\]`));
    expect(got.prompt).toMatch(new RegExp(`  - the character "Taruc" \\[character:${taruc}\\] \\(in The Lamp-Counter\\): .*Lyra's older brother`));
    expect(got.prompt).toMatch(/When you find nothing, say that nothing you were shown says so/);
  });

  it('names the others who share a first name, and marks what says only that name', async () => {
    const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
    const sunder = (await post('characters', { projectId: U, name: 'Lyra Sunder', role: 'Mara\'s ward' })).id;
    writeFileSync(reply, JSON.stringify({ written: 'The records do not say which Lyra.', sources: [], new: '', options: [], ask: '' }));
    const { status } = await request(app).post(`/api/universe-view/${U}/converse`).send({
      inView: { kind: 'character', id: ids.lyra }, thread: [], message: 'What happened to her older brother?',
    });
    expect(status).toBe(200);
    const { prompt } = JSON.parse(readFileSync(heard, 'utf8'));
    expect(prompt).toMatch(new RegExp(`OTHERS ALSO CALLED Lyra: Lyra Sunder \\(Mara's ward\\) \\[character:${sunder}\\]\\.`));
    expect(prompt).toMatch(/  - the character "Taruc" \[character:[\w-]+\] \(in The Lamp-Counter\) \(says only "Lyra"\): /);
    expect(prompt.split('OTHER RECORDS THAT MENTION IT')[1]).not.toContain(`[character:${sunder}]`);
  });

  it('finds a name of two letters as a whole word with its capital, and never inside another word', async () => {
    const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
    const bo = (await post('characters', { projectId: U, name: 'Bo Larsen', role: 'Lamp-keeper' })).id;
    const ivo = (await post('characters', { projectId: U, name: 'Ivo', role: 'Ferryman', background: 'Taught to row by Bo, who never once came aboard.' })).id;
    const dock = (await post('locations', { projectId: U, name: 'Bolt Quay', description: 'Where the boat ties up; both tides reach it.' })).id;
    writeFileSync(reply, JSON.stringify({ written: 'Ivo learned from Bo.', sources: [], new: '', options: [], ask: '' }));
    const { status } = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'character', id: bo }, thread: [], message: 'Who did Bo teach?' });
    expect(status).toBe(200);
    const mentions = JSON.parse(readFileSync(heard, 'utf8')).prompt.split('OTHER RECORDS THAT MENTION IT')[1] ?? '';
    expect(mentions).toContain(`[character:${ivo}]`);
    expect(mentions).not.toContain(`[place:${dock}]`);
  });

  it('says where an answer has got to as it goes, when asked for a stream, and ends with the answer and a next message', async () => {
    writeFileSync(reply, JSON.stringify({ written: 'She is recorded.', sources: [], new: '', options: [], ask: '', next: 'Show me what Mara knows about her' }));
    const res = await request(app).post(`/api/universe-view/${U}/converse`).set('Accept', 'text/event-stream')
      .send({ inView: { kind: 'character', id: ids.lyra }, thread: [], message: 'Who is she?' })
      .buffer(true).parse((r, done) => { let text = ''; r.on('data', (c) => { text += c; }); r.on('end', () => done(null, text)); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    const events = String(res.body).split('\n\n').filter(Boolean).map((chunk) => JSON.parse(chunk.replace(/^data: /, '')));
    expect(events.map((e) => e.stage)).toEqual(['reading', 'asking', 'answer']);
    expect(events[0].text).toBe('Reading what is recorded about Lyra of the Outer Rim');
    expect(events[1].text).toMatch(/^Codex is reading Lyra of the Outer Rim(,| and) \d+ records? that mentions? Lyra/);
    expect(events[2].answer).toMatchObject({ written: 'She is recorded.', next: 'Show me what Mara knows about her' });
  });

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
    shownFile = got.image.slice(8);
    expect(got.argv.at(-1)).toBe('-');
    expect(got.argv.indexOf(got.image)).toBeLessThan(got.argv.length - 1);
    expect(got.prompt).toMatch(/IN VIEW: the picture "The lamp-sky"/);
    expect(got.prompt).toMatch(/The picture is attached/);
    expect(got.prompt).toMatch(new RegExp(`Mara Sunder \\(Convoy navigator\\) \\[character:${ids.mara}\\]`));
    expect(got.prompt).toMatch(/Author \(about Nexus Prime\): Earlier\./);
    expect(got.prompt).toMatch(/WHAT IS RECORDED ABOUT WHAT THE PICTURE SHOWS, the place Nexus Prime:\nWhat it is: A cluster of asteroids\./);
    expect(got.prompt).toMatch(/OTHER RECORDS THAT MENTION IT\. Read them before answering/);
    expect(got.prompt).toMatch(new RegExp(`  - the event "The Burning of the Warrens" \\[event:${ids.burning}\\]: The sky over Nexus Prime went white\\.`));
  });

  it('counts a record the answer names as drawn on, though it did not list it', () => {
    const known = new Map([['character:c1', 'Mara Sunder'], ['character:c2', 'Lyra of the Outer Rim'], ['chapter:x', 'The Lamp-Counter: Two']]);
    const answer = readViewAnswer(JSON.stringify({ written: 'Mara Sunder keeps her.', new: '', sources: [], options: [{ label: 'Keep her', text: 'Mara keeps her.' }] }), known);
    expect(answer.sources).toEqual([{ kind: 'character', id: 'c1', name: 'Mara Sunder' }]);
    expect(answer.options).toEqual([{ label: 'Keep her', text: 'Mara keeps her.' }]);
  });

  it('takes an answer that is not the JSON asked for as something new it said', () => {
    expect(readViewAnswer('Just words.')).toEqual({ written: '', sources: [], new: 'Just words.', options: [], ask: '', next: '', open: null, changes: [] });
  });
});

describe('keeping what the conversation proposes', () => {
  let corin; let wren;
  beforeAll(async () => {
    const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
    corin = (await post('characters', { projectId: U, name: 'Corin Vale', role: 'Ferry pilot', background: 'Grew up on the ferries.' })).id;
    wren = (await post('characters', { projectId: U, name: 'Wren Vale', role: 'Lamp tender' })).id;
  });

  it('asks for edits as changes, never as text to paste, naming the fields it may change', async () => {
    writeFileSync(reply, JSON.stringify({ written: 'Recorded.', sources: [], new: '', options: [], ask: '', next: '', changes: [] }));
    await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'character', id: corin }, thread: [], message: 'Go with A' });
    const { prompt } = JSON.parse(readFileSync(heard, 'utf8'));
    expect(prompt).toMatch(/make the edits yourself, in\n"changes"/);
    expect(prompt).toMatch(/Never write\ntext for the author to copy or paste/);
    expect(prompt).toMatch(/  event: date \(When\), description \(What happened\), account \(The account\)/);
    expect(prompt).toMatch(/TIE KINDS, between characters and societies only: parent_of, child_of, sibling/);
  });

  it('shows each change against what it replaces, keeps them all at once, and undoes them', async () => {
    writeFileSync(reply, JSON.stringify({ written: 'Corin grew up on the ferries.', sources: [], new: 'He is Wren\'s brother.', options: [], ask: '', next: '', changes: [
      { kind: 'character', id: corin, field: 'background', value: 'Grew up on the ferries with his sister Wren.' },
      { kind: 'event', id: ids.burning, field: 'date', value: 'Year 623' },
      { tie: { from: `character:${corin}`, to: `character:${wren}`, type: 'sibling', note: 'older brother' } },
      { kind: 'character', id: corin, field: 'name', value: 'Not a field it may change' },
    ] }));
    const { body } = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'character', id: corin }, thread: [], message: 'Make him her brother' });
    expect(body.changes).toEqual([
      expect.objectContaining({ kind: 'character', id: corin, field: 'background', label: 'History', before: 'Grew up on the ferries.', protected: false }),
      expect.objectContaining({ kind: 'event', id: ids.burning, field: 'date', label: 'When', before: '' }),
      expect.objectContaining({ kind: 'tie', type: 'sibling', words: 'sibling of', from: expect.objectContaining({ id: corin }), to: expect.objectContaining({ id: wren }) }),
    ]);

    const kept = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: body.changes, about: { kind: 'character', id: corin } });
    expect(kept.status).toBe(200);
    expect(kept.body.kept).toMatchObject({ count: 3 });
    expect((await db.get('SELECT background FROM characters WHERE id = ?', corin)).background).toBe('Grew up on the ferries with his sister Wren.');
    expect(await db.get('SELECT date, year FROM timeline_events WHERE id = ?', ids.burning)).toEqual({ date: 'Year 623', year: 623 });
    expect(await db.get('SELECT relationship_type, source_draft_id FROM canon_relationships WHERE source_entity_id = ? AND target_entity_id = ?', corin, wren))
      .toEqual({ relationship_type: 'sibling', source_draft_id: kept.body.kept.id });

    const again = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'character', id: corin }, thread: [], message: 'Make him her brother' });
    expect(again.body.changes.find((c) => c.kind === 'tie')).toMatchObject({ already: true });

    const undone = await request(app).post(`/api/universe-view/${U}/keep/${kept.body.kept.id}/undo`).send({});
    expect(undone.body).toEqual({ undone: 3, leftAsIs: [] });
    expect((await db.get('SELECT background FROM characters WHERE id = ?', corin)).background).toBe('Grew up on the ferries.');
    expect(await db.get('SELECT date, year FROM timeline_events WHERE id = ?', ids.burning)).toEqual({ date: '', year: null });
    expect(await db.get('SELECT id FROM canon_relationships WHERE source_entity_id = ? AND target_entity_id = ?', corin, wren)).toBeNull();
  });

  it('keeps nothing when a field changed since the author saw it, or its record is protected', async () => {
    const stale = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: [
      { kind: 'character', id: corin, field: 'role', value: 'Ferry captain', before: 'Something else' },
      { kind: 'character', id: wren, field: 'role', value: 'Lamp keeper', before: 'Lamp tender' },
    ] });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/^Nothing was kept: Corin Vale: role changed since you saw it/);
    expect(stale.body.refused).toEqual([`character:${corin}:role`]);
    expect((await db.get('SELECT role FROM characters WHERE id = ?', wren)).role).toBe('Lamp tender');
    await db.run('UPDATE characters SET is_protected = true WHERE id = ?', wren);
    const locked = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: [{ kind: 'character', id: wren, field: 'role', value: 'Lamp keeper', before: 'Lamp tender' }] });
    expect(locked.status).toBe(409);
    expect(locked.body.error).toMatch(/Wren Vale is protected/);
    // Shown that it is protected, the author may still choose to change it.
    const chosen = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: [{ kind: 'character', id: wren, field: 'role', value: 'Lamp tender, still', before: 'Lamp tender', protected: true }] });
    expect(chosen.status).toBe(200);
    await request(app).post(`/api/universe-view/${U}/keep/${chosen.body.kept.id}/undo`).send({});
    expect((await db.get('SELECT role FROM characters WHERE id = ?', wren)).role).toBe('Lamp tender');
    await db.run('UPDATE characters SET is_protected = false WHERE id = ?', wren);
  });

  it('undoes a keep but leaves a field changed again since, and says which', async () => {
    const k = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: [{ kind: 'character', id: wren, field: 'role', value: 'Lamp keeper', before: 'Lamp tender' }] });
    expect(k.status).toBe(200);
    await db.run('UPDATE characters SET role = ? WHERE id = ?', 'Lamp warden', wren);
    const u = await request(app).post(`/api/universe-view/${U}/keep/${k.body.kept.id}/undo`).send({});
    expect(u.body).toEqual({ undone: 0, leftAsIs: ['Wren Vale: role'] });
    expect((await db.get('SELECT role FROM characters WHERE id = ?', wren)).role).toBe('Lamp warden');
  });
});

it('picture files are gone after the run', () => {
  expect(shownFile).toBeTruthy();
  expect(existsSync(shownFile)).toBe(false);
});

it('shares the records that mention something fairly between kinds, so none crowds out the rest', async () => {
  const { fairShare } = await import('../deskLookup.js');
  const found = [...Array(8)].map((_, i) => ({ kind: 'event', id: `e${i}` })).concat([{ kind: 'character', id: 'c0' }, { kind: 'character', id: 'c1' }]);
  expect(fairShare(found, 4).map((m) => m.id)).toEqual(['e0', 'c0', 'e1', 'c1']);
  expect(fairShare(found, 24)).toHaveLength(10);
});

describe('a story zoomed out', () => {
  const drawing = (extra = {}) => JSON.stringify({
    question: 'Will Lyra count the last lamp?',
    threads: [{ character: `character:${ids.lyra}`, name: 'Lyra', chapters: [1, 2, 9] }, { character: '', name: 'Nobody', chapters: [] }],
    meetings: [{ chapter: 2, threads: ['Lyra', 'Someone else'] }],
    turns: [{ chapter: 1, thread: 'Lyra', label: 'She starts counting', note: 'the lamps over Nexus Prime' }, { chapter: 7, thread: 'Lyra', label: 'Out of range', note: '' }],
    tension: [0.3, 1.7],
    arcs: [{ thread: 'Lyra', believes: 'the sky does nothing', breaks: { chapter: 2, text: 'it does' }, becomes: 'a girl who watches it' }],
    themes: [{ name: 'counting as keeping', thread: 'Lyra', from: 1, to: 2 }],
    unshaped: [{ after: 2, question: 'What does she see?' }],
    flags: [{ chapter: 2, text: 'Is she nine or seven?' }],
    ...extra,
  });

  it('has nothing kept at first, then draws its movement from its chapters and keeps it with the story', async () => {
    const first = await request(app).get(`/api/universe-view/${U}/movement/${ids.story}`);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ movement: null, stale: false, chapters: [{ id: ids.ch1, number: 1 }, { id: ids.ch2, number: 2 }] });

    writeFileSync(reply, drawing());
    const drawn = await request(app).post(`/api/universe-view/${U}/movement/${ids.story}`).send({});
    expect(drawn.status).toBe(200);
    // Only what can be drawn: chapters that exist, threads that are named, stakes from 0 to 1.
    expect(drawn.body.movement).toMatchObject({
      question: 'Will Lyra count the last lamp?',
      threads: [{ name: 'Lyra', character: ids.lyra, chapters: [1, 2] }],
      meetings: [],
      turns: [{ chapter: 1, thread: 'Lyra', label: 'She starts counting' }],
      tension: [0.3, 1],
      arcs: [{ thread: 'Lyra', breaks: { chapter: 2, text: 'it does' } }],
      themes: [{ name: 'counting as keeping', from: 1, to: 2 }],
      unshaped: [{ after: 2, question: 'What does she see?' }],
      flags: [{ chapter: 2, text: 'Is she nine or seven?' }],
    });
    const { prompt } = JSON.parse(readFileSync(heard, 'utf8'));
    expect(prompt).toMatch(/THE CHAPTERS, in order:\n1\. Two hundred and twelve\n {3}What happens: Lyra counts\./);
    expect(prompt).toMatch(/From its prose: Lyra counted the lamps over Nexus Prime\./);

    const kept = await request(app).get(`/api/universe-view/${U}/movement/${ids.story}`);
    expect(kept.body).toMatchObject({ stale: false, movement: { question: 'Will Lyra count the last lamp?' } });
    // Its other shape is untouched.
    expect((await request(app).get(`/api/universe-view/${U}/item/story/${ids.story}`)).body).toMatchObject({ seed: 'A child counts the lamps.', decisions: ['A countdown.'] });
  });

  it('says when its chapters have changed since it was drawn', async () => {
    await new Promise((r) => setTimeout(r, 5));
    await request(app).patch(`/api/derivatives/surface/${ids.ch1}`).send({ content: 'Lyra counted the lamps, and one went out.' });
    expect((await request(app).get(`/api/universe-view/${U}/movement/${ids.story}`)).body.stale).toBe(true);
  });

  it('keeps nothing from a drawing with no one in it', async () => {
    writeFileSync(reply, drawing({ threads: [] }));
    const drawn = await request(app).post(`/api/universe-view/${U}/movement/${ids.story}`).send({});
    expect(drawn.status).toBe(502);
    expect((await request(app).get(`/api/universe-view/${U}/movement/${ids.story}`)).body.movement).toMatchObject({ question: 'Will Lyra count the last lamp?' });
  });

  it('lists each story with where it stands', async () => {
    const story = (await request(app).get(`/api/universe-view/${U}/tree`)).body.stories.find((s) => s.id === ids.story);
    expect(story).toMatchObject({ written: 2, decisions: 1, openQuestions: 1, seed: 'A child counts the lamps.' });
  });
});

describe('the structure a story follows', () => {
  const kept = async (id = ids.story) => (await request(app).get(`/api/universe-view/${U}/movement/${id}`)).body;
  const choose = (key, id = ids.story) => request(app).put(`/api/universe-view/${U}/structure/${id}`).send({ key });
  const place = (beat, chapterId, id = ids.story) => request(app).put(`/api/universe-view/${U}/structure/${id}/beats/${beat}`).send({ chapterId });
  const ask = (id = ids.story) => request(app).post(`/api/universe-view/${U}/structure/${id}/place`).send({});
  const beatOf = (body, key) => body.structure.beats.find((b) => b.key === key);
  const say = async (inView) => {
    writeFileSync(reply, JSON.stringify({ written: 'It is recorded.', sources: [], new: '', options: [], ask: '', next: '' }));
    await request(app).post(`/api/universe-view/${U}/converse`).send({ inView, thread: [], message: 'Where does this sit?' });
    return JSON.parse(readFileSync(heard, 'utf8')).prompt;
  };

  it('follows none at first, and names the structures there are to choose between', async () => {
    const body = await kept();
    expect(body.structure).toBeNull();
    expect(body.structures.map((x) => x.name)).toEqual(['Three-act', 'Hero\'s journey', 'Fichtean curve', 'Story circle (Dan Harmon)']);
    // Nothing is said of a structure to the conversation until one is chosen.
    expect(await say({ kind: 'story', id: ids.story })).not.toMatch(/STRUCTURE/);
  });

  it('is chosen for a story and kept with it, every beat waiting for a chapter, the rest of its shape untouched', async () => {
    const chosen = await choose('three_act');
    expect(chosen.status).toBe(200);
    expect(chosen.body.structure).toMatchObject({ key: 'three_act', name: 'Three-act', of: null, stale: false });
    expect(chosen.body.structure.parts.map((x) => x.name)).toEqual(['Act I: Setup', 'Act II: Confrontation', 'Act III: Resolution']);
    expect(chosen.body.structure.beats).toHaveLength(8);
    expect(chosen.body.structure.beats.every((b) => b.chapter === null && b.by === null)).toBe(true);
    // The drawing kept with it, and what is decided about it, are as they were.
    expect(chosen.body.movement).toMatchObject({ question: 'Will Lyra count the last lamp?' });
    expect((await request(app).get(`/api/universe-view/${U}/item/story/${ids.story}`)).body).toMatchObject({
      seed: 'A child counts the lamps.', decisions: ['A countdown.'], structure: { key: 'three_act' },
    });
  });

  it('refuses a structure there is none of, and a story that is not in this universe', async () => {
    expect((await choose('seven_point')).status).toBe(400);
    expect((await choose('three_act', 'no-such-story')).status).toBe(404);
    expect((await kept()).structure.key).toBe('three_act');
  });

  it('lets the author place a beat on a chapter, or take it off again, and refuses what is not there', async () => {
    const placed = await place('midpoint', ids.ch2);
    expect(placed.status).toBe(200);
    expect(beatOf(placed.body, 'midpoint')).toMatchObject({ chapter: 2, chapterTitle: 'The second night', by: 'author', how: '' });
    // Taken off its chapter, a beat is nobody's again: as if it had never been placed.
    expect(beatOf((await place('climax', ids.ch1)).body, 'climax')).toMatchObject({ chapter: 1, by: 'author' });
    expect(beatOf((await place('climax', null)).body, 'climax')).toMatchObject({ chapter: null, by: null });
    expect((await place('midpoint', 'no-such-chapter')).status).toBe(400);
    expect((await place('twist', ids.ch1)).status).toBe(404);
    expect(beatOf(await kept(), 'midpoint').chapter).toBe(2);
  });

  it('has the collaborator place only what the author has not, with how each chapter carries its beat', async () => {
    writeFileSync(reply, JSON.stringify({ beats: [
      { beat: 'setup', chapter: 1, how: 'Lyra counts the lamps' },
      { beat: 'midpoint', chapter: 1, how: 'not its to move' },
      { beat: 'inciting', chapter: 7, how: 'no such chapter' },
    ] }));
    const placed = await ask();
    expect(placed.status).toBe(200);
    expect(beatOf(placed.body, 'setup')).toMatchObject({ chapter: 1, by: 'agent', how: 'Lyra counts the lamps' });
    expect(beatOf(placed.body, 'midpoint')).toMatchObject({ chapter: 2, by: 'author' });
    expect(beatOf(placed.body, 'inciting')).toMatchObject({ chapter: null, by: null });
    expect(placed.body.structure.stale).toBe(false);
    const { prompt } = JSON.parse(readFileSync(heard, 'utf8'));
    expect(prompt).toContain('THE STRUCTURE: Three-act.');
    expect(prompt).toMatch(/THE AUTHOR HAS PLACED THESE THEMSELVES\.[^\n]*\n {2}midpoint: chapter 2\n\n/);
    expect(prompt).toMatch(/THE CHAPTERS, in order:\n1\. Two hundred and twelve\n {3}What happens: Lyra counts\./);
    expect(prompt).toContain('Seed: A child counts the lamps.');
  });

  it('takes away what the collaborator placed before when it leaves that beat out the next time', async () => {
    writeFileSync(reply, JSON.stringify({ beats: [{ beat: 'inciting', chapter: 1, how: 'one lamp goes out' }] }));
    const again = await ask();
    expect(beatOf(again.body, 'setup')).toMatchObject({ chapter: null, by: null });
    expect(beatOf(again.body, 'inciting')).toMatchObject({ chapter: 1, by: 'agent', how: 'one lamp goes out' });
    expect(beatOf(again.body, 'midpoint')).toMatchObject({ chapter: 2, by: 'author' });
  });

  it('keeps what it had when an answer cannot be read', async () => {
    writeFileSync(reply, 'I could not decide.');
    expect((await ask()).status).toBe(502);
    expect(beatOf(await kept(), 'inciting')).toMatchObject({ chapter: 1, by: 'agent' });
  });

  it('says when its chapters have changed since the collaborator placed them', async () => {
    await new Promise((r) => setTimeout(r, 5));
    await request(app).patch(`/api/derivatives/surface/${ids.ch2}`).send({ content: 'The second night she counted again.' });
    expect((await kept()).structure.stale).toBe(true);
  });

  it('lets the author take over a beat the collaborator placed: its words for how stay while it stays on that chapter', async () => {
    expect(beatOf((await place('inciting', ids.ch1)).body, 'inciting')).toMatchObject({ chapter: 1, by: 'author', how: 'one lamp goes out' });
    expect(beatOf((await place('inciting', ids.ch2)).body, 'inciting')).toMatchObject({ chapter: 2, by: 'author', how: '' });
    // Nothing of the collaborator's is left, so there is nothing to be out of date.
    expect((await kept()).structure.stale).toBe(false);
  });

  it('tells the conversation the structure of the story in view, and what the chapter in view carries', async () => {
    const story = await say({ kind: 'story', id: ids.story });
    expect(story).toContain('THE STRUCTURE THE AUTHOR CHOSE FOR IT: Three-act.');
    expect(story).toContain('It has 2 chapters so far; 2 of the 8 beats are placed on a chapter.');
    expect(story).toContain('Carried by: chapter 2, "The second night", placed by the author.');
    expect(story).toContain('Use it as a guide to pacing');
    expect(story).toMatch(/CHAPTERS:\n {2}1\. Two hundred and twelve/);
    const chapter = await say({ kind: 'chapter', id: ids.ch2 });
    expect(chapter).toMatch(/In the story "The Lamp-Counter" \[story:[^\]]+\], chapter 2 of 2\./);
    expect(chapter).toContain('THE CHAPTER IN VIEW IS CHAPTER 2 OF 2. It carries: Inciting incident; Midpoint.');
    expect(await say({ kind: 'chapter', id: ids.ch1 })).toContain('THE CHAPTER IN VIEW IS CHAPTER 1 OF 2. It carries: none of the beats.');
    // A place in view is asked about as it always was: no structure, and no word about pacing.
    expect(await say({ kind: 'place', id: ids.cluster })).not.toMatch(/guide to pacing|THE STRUCTURE/);
  });

  it('gives a chapter in view its place in the story and the structure, for the panel', async () => {
    const chapter = (await request(app).get(`/api/universe-view/${U}/item/chapter/${ids.ch2}`)).body;
    expect(chapter).toMatchObject({ position: { number: 2, of: 2 }, structure: { key: 'three_act' }, previous: { id: ids.ch1, title: 'Two hundred and twelve' }, next: null });
  });

  it('gives a telling its story\'s structure with beats of its own to place, and sets the story\'s when chosen from the telling', async () => {
    const telling = await kept(ids.telling);
    expect(telling.structure).toMatchObject({ key: 'three_act', of: { id: ids.story, title: 'The Lamp-Counter' } });
    // Where the story's beats land is the story's: the telling has its own parts, and none placed.
    expect(telling.structure.beats.every((b) => b.chapter === null)).toBe(true);
    // It has no parts yet, so nothing to place on.
    expect((await ask(ids.telling)).status).toBe(409);
    expect((await choose('story_circle', ids.telling)).body.structure).toMatchObject({ key: 'story_circle', of: { id: ids.story } });
    expect((await kept()).structure).toMatchObject({ key: 'story_circle', name: 'Story circle', of: null });
  });

  it('keeps where the beats were placed for a structure while another is tried, and while none is followed', async () => {
    expect(beatOf((await choose('three_act')).body, 'midpoint')).toMatchObject({ chapter: 2, by: 'author' });
    const none = await choose(null);
    expect(none.status).toBe(200);
    expect(none.body.structure).toBeNull();
    // With none followed there is nothing to place, by hand or by the collaborator.
    expect((await place('midpoint', ids.ch1)).status).toBe(409);
    expect((await ask()).status).toBe(409);
    expect(await say({ kind: 'story', id: ids.story })).not.toMatch(/THE STRUCTURE/);
    expect(beatOf((await choose('three_act')).body, 'inciting')).toMatchObject({ chapter: 2, by: 'author' });
    await choose(null);
  });
});

describe('who belongs to what is in view', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;

  it('marks the main characters in the tree, so the list can show them before everyone', async () => {
    await db.run(`UPDATE characters SET importance = 'principal' WHERE id = ?`, ids.lyra);
    const { body } = await request(app).get(`/api/universe-view/${U}/tree`);
    const cast = body.groups.find((g) => g.kind === 'character').items;
    expect(cast.find((c) => c.id === ids.lyra).main).toBe(true);
    expect(cast.find((c) => c.id === ids.mara).main).toBe(false);
  });

  it('names the people in a chapter in the order it names them, by a first name too when it can only mean one of them', async () => {
    // Two people called Lyra: prose that says only "Lyra" means the one the story is about.
    const other = (await request(app).post('/api/characters').send({ projectId: U, name: 'Lyra Sunder', role: 'Engineer' })).body.id;
    await request(app).patch(`/api/derivatives/surface/${ids.ch1}`).send({ content: 'Mara Sunder kept the watch. Lyra counted the lamps over Nexus Prime.' });
    const chapter = await item('chapter', ids.ch1);
    // What happens in it ("Lyra counts.") is read before its prose, so she is named first.
    expect(chapter.people.map((p) => p.name)).toEqual(['Lyra of the Outer Rim', 'Mara Sunder']);
    expect(chapter.people.some((p) => p.id === other)).toBe(false);
    // A story with no cast kept for it has whoever its chapters name.
    expect((await item('story', ids.story)).people.map((p) => p.name)).toEqual(expect.arrayContaining(['Mara Sunder', 'Lyra of the Outer Rim']));
  });

  it('names the people at a place, counting the places inside it, and the people in an event', async () => {
    await db.run('UPDATE characters SET current_location_id = ? WHERE id = ?', ids.overlook, ids.mara);
    expect((await item('place', ids.cluster)).people.map((p) => p.id)).toEqual([ids.mara]);
    await db.run('UPDATE timeline_events SET characters = ?::jsonb WHERE id = ?', JSON.stringify([ids.lyra]), ids.burning);
    expect((await item('event', ids.burning)).people.map((p) => p.id)).toEqual([ids.lyra]);
  });
});

describe("a place's maps", () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;

  beforeAll(async () => {
    const { keepBytes } = await import('../mediaStore.js');
    const kept = await keepBytes(PNG, 'image/png');
    // A map of the universe and a map of Nexus Prime, kept as the Geography page keeps them: a picture of kind map, and its map row.
    const add = async (id, locationId, subjectType, subjectId, purpose = '') => {
      await db.run(`INSERT INTO media_assets (id, project_id, url, kind, title, subject_type, subject_id) VALUES (?, ?, ?, 'map', '', ?, ?)`, `pic-${id}`, U, kept.url, subjectType, subjectId);
      await db.run('INSERT INTO location_maps (id, project_id, location_id, media_asset_id, purpose, is_primary) VALUES (?, ?, ?, ?, ?, TRUE)', id, U, locationId, `pic-${id}`, purpose);
    };
    await add('map-universe', null, 'universe', U);
    await add('map-cluster', ids.cluster, 'location', ids.cluster, 'The docks and the market');
    ids.vault = (await request(app).post('/api/locations').send({ projectId: U, name: 'Resonance Vault' })).body.id;
    await request(app).patch(`/api/locations/${ids.vault}`).send({ parentId: ids.cluster });
    await request(app).put(`/api/maps/map-cluster/pins/${ids.overlook}`).send({ x: 0.25, y: 0.5 });
    await request(app).put(`/api/maps/map-universe/pins/${ids.cluster}`).send({ x: 0.8, y: 0.1, status: 'proposed' });
  });

  it("names the universe's own map in the tree, for Places to open on", async () => {
    expect((await request(app).get(`/api/universe-view/${U}/tree`)).body.universeMap).toEqual({ id: 'pic-map-universe' });
  });

  it('gives a place its maps with what each marks, what is inside it but on no map, and the way back up', async () => {
    const place = await item('place', ids.cluster);
    expect(place.path).toEqual([]);
    expect(place.universeMap).toEqual({ id: 'pic-map-universe' });
    expect(place.maps).toEqual([expect.objectContaining({
      id: 'map-cluster', pictureId: 'pic-map-cluster', purpose: 'The docks and the market', opensFirst: true,
      pins: [expect.objectContaining({ id: ids.overlook, name: 'Rust-Bazaar Overlook', x: 0.25, y: 0.5, guessed: false, hasMap: false, inside: 0 })],
      off: [expect.objectContaining({ id: ids.vault, name: 'Resonance Vault' })],
    })]);
    const inner = await item('place', ids.overlook);
    expect(inner.path).toEqual([{ id: ids.cluster, name: 'Nexus Prime' }]);
    expect(inner.maps).toEqual([]);
  });

  it("gives a map chosen from the tree its own marks: the universe's map marks the outermost places, and says which spots are guesses", async () => {
    const universe = await item('map', 'pic-map-universe');
    expect(universe).toMatchObject({ kind: 'map', path: [], universeMap: null });
    expect(universe.maps).toHaveLength(1);
    expect(universe.maps[0].pins).toEqual([expect.objectContaining({ id: ids.cluster, guessed: true, hasMap: true, inside: 2 })]);
    const ofPlace = await item('map', 'pic-map-cluster');
    expect(ofPlace.path).toEqual([{ id: ids.cluster, name: 'Nexus Prime' }]);
    expect(ofPlace.universeMap).toEqual({ id: 'pic-map-universe' });
    expect(ofPlace.maps.map((m) => m.id)).toEqual(['map-cluster']);
  });

  it('shows the agent the map of the place in view, once, and says what it marks and roughly where', async () => {
    writeFileSync(reply, JSON.stringify({ written: 'The overlook is marked on the left.', sources: [], new: '', options: [], ask: '' }));
    const { status } = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'place', id: ids.cluster }, message: 'What is on the left?' });
    expect(status).toBe(200);
    const got = JSON.parse(readFileSync(heard, 'utf8'));
    expect(got.imageThere).toBe(true);
    expect(got.argv.filter((a) => a.startsWith('--image='))).toHaveLength(1);
    expect(got.prompt).toMatch(new RegExp(`ITS MAP \\(The docks and the market\\) MARKS: Rust-Bazaar Overlook \\[place:${ids.overlook}\\] \\(middle left\\)`));
    expect(got.prompt).toMatch(/Inside it but not on the map: Resonance Vault/);
  });
});

describe('the timeline, for drawing', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;
  const made = {};

  beforeAll(async () => {
    const add = async (key, title, date, parent = null) => {
      made[key] = (await request(app).post('/api/events').send({ projectId: U, title, date })).body.id;
      // An event is made at the top and then moved inside another, as the Timeline page does it.
      if (parent) await request(app).patch(`/api/events/${made[key]}`).send({ parentId: parent });
    };
    await add('fall', 'The Fall', '');
    await add('breach', 'The Breach', 'Year 304, the second hour', made.fall);
    await add('landing', 'The Landing', 'Year 304, the first hour', made.fall);
    await add('siege', 'The Siege', 'Year 301', made.fall);
    await add('rescue', 'The Rescue', 'Year 622');
    await add('meeting', 'The Meeting', '');
    // The landing came before the breach, though the breach sorts first by name.
    await db.run('UPDATE timeline_events SET before_event_ids = ? WHERE id = ?', JSON.stringify([made.breach]), made.landing);
  });

  it('gives the outermost events in order, an event that holds others running over their years, and the undated apart', async () => {
    const whole = await item('timeline', 'all');
    expect(whole).toMatchObject({ kind: 'timeline', id: 'all', name: 'Timeline' });
    const fall = whole.timeline.events.find((e) => e.id === made.fall);
    expect(fall).toMatchObject({ name: 'The Fall', year: null, from: 301, to: 304, inside: 3 });
    const order = whole.timeline.events.map((e) => e.id);
    expect(order.indexOf(made.fall)).toBeLessThan(order.indexOf(made.rescue));
    expect(whole.timeline.events.find((e) => e.id === made.rescue)).toMatchObject({ from: 622, to: 622, inside: 0 });
    expect(whole.timeline.undated.map((e) => e.id)).toContain(made.meeting);
    expect(whole.timeline.events.some((e) => e.id === made.breach)).toBe(false);
  });

  it('gives what happened inside an event in the order it happened, within a year by what comes before what, and the way back out', async () => {
    const fall = await item('event', made.fall);
    expect(fall.timeline.events.map((e) => e.name)).toEqual(['The Siege', 'The Landing', 'The Breach']);
    expect(fall.path).toEqual([]);
    const breach = await item('event', made.breach);
    expect(breach.path).toEqual([{ id: made.fall, name: 'The Fall' }]);
    expect(breach.timeline).toBeNull();
  });

  it('tells the agent the timeline in view, in order', async () => {
    writeFileSync(reply, JSON.stringify({ written: 'The landing came first.', sources: [], new: '', options: [], ask: '' }));
    const { status } = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'event', id: made.fall }, message: 'What came first?' });
    expect(status).toBe(200);
    const got = JSON.parse(readFileSync(heard, 'utf8'));
    expect(got.prompt).toMatch(new RegExp(`WHAT HAPPENED INSIDE IT, IN ORDER: 301, The Siege \\[event:${made.siege}\\]; 304, The Landing \\[event:${made.landing}\\]; 304, The Breach`));
  });
});

describe('the cast, for the page Characters opens on', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;
  const made = {};

  beforeAll(async () => {
    const add = async (key, name, role, from, to, open = false) => {
      made[key] = (await request(app).post('/api/characters').send({ projectId: U, name, role })).body.id;
      await db.run('UPDATE characters SET active_timeframe_start = ?::int, active_timeframe_end = ?::int, active_timeframe_open = ? WHERE id = ?', from, to, open, made[key]);
    };
    await add('solenne', 'Solenne Vane', 'Heiress', 292, 304);
    await add('malakor', 'Lord Malakor Vane', 'Warlord', 270, null, true);
    await add('elias', 'Elias Vane', 'Founder', 238, 285);
    await add('quill', 'Quill', 'Drifter', null, null);
    for (const id of [made.malakor, made.solenne]) await db.run(`UPDATE characters SET importance = 'principal' WHERE id = ?`, id);
    const { keepBytes } = await import('../mediaStore.js');
    const kept = await keepBytes(PNG, 'image/png');
    await request(app).post('/api/media').send({ projectId: U, url: kept.url, kind: 'reference', title: 'Malakor at the gate', subject: { type: 'character', id: made.malakor }, adopt: true });
  });

  it('gives the main characters, each with a picture when one is recorded of them', async () => {
    const whole = await item('cast', 'all');
    expect(whole).toMatchObject({ kind: 'cast', id: 'all', name: 'Characters' });
    expect(whole.detail).toBe(`${whole.cast.total} characters, 3 main, ${whole.cast.houses.length} houses`);
    // Lyra was made a main character earlier in this file; the list is in name order, as the left list shows it.
    expect(whole.cast.main.map((p) => p.name)).toEqual(['Lord Malakor Vane', 'Lyra of the Outer Rim', 'Solenne Vane']);
    const malakor = whole.cast.main.find((p) => p.id === made.malakor);
    expect(malakor).toMatchObject({ detail: 'Warlord', main: true, from: 270, to: null, open: true });
    expect(malakor.picture.url).toMatch(/^\/media-files\/.+\.png$/);
    expect(whole.cast.main.find((p) => p.id === made.solenne).picture).toBeNull();
  });

  it('groups everyone by house in the order they lived, sets apart those of no house, and gives the years the cast spans', async () => {
    const { cast } = await item('cast', 'all');
    const vane = cast.houses.find((h) => h.name === 'House Vane');
    expect(vane.members.map((p) => [p.name, p.from, p.to])).toEqual([['Elias Vane', 238, 285], ['Lord Malakor Vane', 270, null], ['Solenne Vane', 292, 304]]);
    expect(vane.members.find((p) => p.id === made.malakor).main).toBe(true);
    expect(cast.houses.some((h) => h.name === 'Clan Sunder')).toBe(true);
    // One of a name is no house, and neither is a name that is a place ("of the Outer Rim").
    expect(cast.apart.map((p) => p.name)).toEqual(expect.arrayContaining(['Quill', 'Lyra of the Outer Rim']));
    expect(cast.apart.find((p) => p.id === made.quill)).toMatchObject({ from: null, to: null, open: false });
    expect(cast.total).toBe(cast.houses.reduce((n, h) => n + h.members.length, 0) + cast.apart.length);
    expect(cast.years).toEqual({ from: 238, to: 304 });
  });

  it('tells the agent the cast in view: the main characters, then each house with when its people lived', async () => {
    writeFileSync(reply, JSON.stringify({ written: 'Elias came first.', sources: [], new: '', options: [], ask: '' }));
    const { status } = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'cast', id: 'all' }, message: 'Who founded the house?' });
    expect(status).toBe(200);
    const got = JSON.parse(readFileSync(heard, 'utf8'));
    expect(got.prompt).toContain(`THE MAIN CHARACTERS: Lord Malakor Vane [character:${made.malakor}] (270 onward), Warlord`);
    expect(got.prompt).toContain(`HOUSE VANE: Elias Vane [character:${made.elias}] (238 to 285); Lord Malakor Vane [character:${made.malakor}] (270 onward); Solenne Vane [character:${made.solenne}] (292 to 304)`);
    expect(got.prompt).toMatch(/OF NO HOUSE: .*Quill \[character:/);
  });
});

describe('the list in its two sections, and what Culture holds', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;
  const tree = async () => (await request(app).get(`/api/universe-view/${U}/tree`)).body;
  const made = {};

  beforeAll(async () => {
    const post = async (p, body) => (await request(app).post(`/api/${p}`).send(body)).body;
    made.guild = (await post('factions', { projectId: U, name: 'Scrap-Guild' })).id;
    made.cartel = (await post('factions', { projectId: U, name: 'Orbital Cartel' })).id;
    made.quiet = (await post('factions', { projectId: U, name: 'The Quiet Ones' })).id;
    await db.run('UPDATE factions SET doctrine = ? WHERE id = ?', 'Salvage is owed to whoever reaches it first.', made.guild);
    await db.run('UPDATE factions SET doctrine = ? WHERE id = ?', 'Order is a debt, and debts are collected.', made.cartel);
    // A faith kept as a record of its own, the way the first app kept it: lists, as JSON text.
    await db.run('INSERT INTO religions (id, project_id, name, beliefs, deities) VALUES (?, ?, ?, ?, ?)',
      'faith-view-1', U, 'The Lamp-Keepers', JSON.stringify(['Every lamp is a soul owed a count']), JSON.stringify(['The Unlit']));
    await db.run(`INSERT INTO canon_relationships (id, project_id, source_entity_id, source_entity_type, target_entity_id, target_entity_type, relationship_type, notes)
      VALUES ('tie-view-pol-1', ?, ?, 'faction', ?, 'faction', 'cold_war', 'Over the salvage lanes')`, U, made.guild, made.cartel);
    await db.run(`INSERT INTO canon_relationships (id, project_id, source_entity_id, source_entity_type, target_entity_id, target_entity_type, relationship_type, notes)
      VALUES ('tie-view-pol-2', ?, ?, 'character', ?, 'faction', 'hostile', '')`, U, ids.mara, made.cartel);
    made.cortex = (await post('technologies', { projectId: U, name: 'Drone Frigate Cortex', classification: 'cybernetics' })).id;
    made.binding = (await post('technologies', { projectId: U, name: 'Soul Binding', classification: 'weaponized grief' })).id;
  });

  it('puts the universe\'s own parts under one heading and Culture under another, Religions and Politics each a page', async () => {
    const { groups } = await tree();
    expect(groups.map((g) => `${g.section}:${g.kind}`)).toEqual([
      'universe:character', 'universe:place', 'universe:creature', 'universe:event', 'universe:picture',
      'culture:society', 'culture:religion', 'culture:politics', 'culture:technology',
    ]);
    // Politics lists nothing and counts nothing: it is a page. Religions lists the faiths recorded, and is a page too.
    expect(groups.find((g) => g.kind === 'politics')).toMatchObject({ label: 'Politics', count: null, opensOn: 'politics', items: [] });
    expect(groups.find((g) => g.kind === 'religion')).toMatchObject({ label: 'Religions', count: 1, opensOn: 'religions', items: [{ id: 'faith-view-1', name: 'The Lamp-Keepers' }] });
  });

  it('gives belief both ways it is recorded: the faiths of their own, and what each society believes', async () => {
    const whole = await item('religions', 'all');
    expect(whole).toMatchObject({ kind: 'religions', id: 'all', name: 'Religions' });
    expect(whole.belief.faiths).toEqual([{ id: 'faith-view-1', name: 'The Lamp-Keepers', teaches: ['Every lamp is a soul owed a count'], worships: ['The Unlit'], held: [] }]);
    expect(whole.belief.societies.find((x) => x.id === made.guild)).toMatchObject({ name: 'Scrap-Guild', believes: 'Salvage is owed to whoever reaches it first.' });
    expect(whole.belief.societies.find((x) => x.id === made.quiet).believes).toBe('');
    const withCreed = whole.belief.societies.filter((x) => x.believes).length;
    expect(whole.detail).toBe(`1 faith recorded, ${withCreed} of ${whole.belief.societies.length} societies with a creed`);
    // A faith in view is its record, in the words the author knows.
    expect(await item('religion', 'faith-view-1')).toMatchObject({
      kind: 'religion', name: 'The Lamp-Keepers',
      written: [{ label: 'What it teaches', value: 'Every lamp is a soul owed a count' }, { label: 'Who or what it worships', value: 'The Unlit' }],
    });
    expect((await request(app).get(`/api/universe-view/${U}/item/religion/no-such-faith`)).status).toBe(404);
  });

  it('gives politics from what is recorded: how the powers stand to each other, and to people', async () => {
    const whole = await item('politics', 'all');
    expect(whole).toMatchObject({ kind: 'politics', id: 'all', name: 'Politics', detail: '0 places with a ruler, 1 tie between powers, 1 with people' });
    expect(whole.politics.ruled).toEqual([]);
    expect(whole.politics.between).toEqual([{
      id: 'tie-view-pol-1', type: 'cold_war', reads: 'in cold war with', notes: 'Over the salvage lanes',
      a: { kind: 'society', id: made.guild, name: 'Scrap-Guild' }, b: { kind: 'society', id: made.cartel, name: 'Orbital Cartel' },
    }]);
    expect(whole.politics.withOthers).toMatchObject([{ a: { kind: 'character', id: ids.mara }, b: { kind: 'society', id: made.cartel }, reads: 'hostile to' }]);
    // Nothing is written about how power works in this universe as a whole, or about any place.
    expect(whole.politics.system).toBeNull();
    expect(whole.politics.places).toEqual([]);
  });

  it('tells the agent the page in view: belief, or how the powers stand', async () => {
    writeFileSync(reply, JSON.stringify({ written: 'They are at odds.', sources: [], new: '', options: [], ask: '' }));
    await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'politics', id: 'all' }, message: 'Who is at odds?' });
    expect(JSON.parse(readFileSync(heard, 'utf8')).prompt).toContain(`  - Scrap-Guild [society:${made.guild}] in cold war with Orbital Cartel [society:${made.cartel}]: Over the salvage lanes`);
    await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'religions', id: 'all' }, message: 'Who believes what?' });
    const said = JSON.parse(readFileSync(heard, 'utf8')).prompt;
    expect(said).toContain('FAITHS RECORDED: The Lamp-Keepers [religion:faith-view-1], teaching Every lamp is a soul owed a count, worshipping The Unlit');
    expect(said).toContain(`WHAT SCRAP-GUILD BELIEVES [society:${made.guild}]: Salvage is owed to whoever reaches it first.`);
  });

  it('shelves a technology from its record, in how its Kind begins, and takes it off as it went on', async () => {
    const shelve = (id, shelf) => request(app).post(`/api/universe-view/${U}/shelf/${id}`).send({ shelf });
    const listed = async (id) => (await tree()).groups.find((g) => g.kind === 'technology').items.find((t) => t.id === id);
    // A Kind that only begins like a shelf's word is not on it.
    expect(await listed(made.binding)).toMatchObject({ category: '', detail: 'weaponized grief' });
    expect(await listed(made.cortex)).toMatchObject({ category: '', detail: 'cybernetics' });
    expect((await shelve(made.cortex, 'vehicle')).body).toEqual({ id: made.cortex, shelf: 'vehicle', kind: 'Vehicle: cybernetics' });
    expect(await listed(made.cortex)).toMatchObject({ category: 'vehicle', detail: 'cybernetics' });
    expect((await item('technology', made.cortex)).category).toBe('vehicle');
    // Moved to another shelf, its own kind is not doubled; taken off, it is exactly what it was.
    expect((await shelve(made.cortex, 'weapon')).body.kind).toBe('Weapon: cybernetics');
    expect((await shelve(made.cortex, '')).body.kind).toBe('cybernetics');
    expect((await item('technology', made.cortex)).category).toBe('');
    expect((await shelve(made.cortex, 'furniture')).status).toBe(400);
    expect((await shelve('no-such-technology', 'weapon')).status).toBe(404);
  });
});

describe('where creatures are found', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;
  const made = {};

  beforeAll(async () => {
    made.phantom = (await request(app).post('/api/bestiary').send({ projectId: U, name: 'Voidshroud Phantom', category: 'rift_haunting' })).body.id;
    made.elsewhere = (await request(app).post('/api/locations').send({ projectId: U, name: 'Zeta Station' })).body.id;
    // It is recorded once, at the overlook, which is inside the cluster.
    made.range = (await request(app).post(`/api/bestiary/surface/${made.phantom}/range`).send({ locationId: ids.overlook, notes: 'Hunts the gantries' })).body.id;
  });

  it('says where a creature is found, with what it does there', async () => {
    const phantom = await item('creature', made.phantom);
    expect(phantom.found).toMatchObject([{ id: ids.overlook, name: 'Rust-Bazaar Overlook', notes: 'Hunts the gantries' }]);
    expect(typeof phantom.found[0].rangeId).toBe('string');
  });

  it('shows a place the creatures found there, and those found anywhere inside it with where', async () => {
    const overlook = await item('place', ids.overlook);
    expect(overlook.creatures).toMatchObject([{ id: made.phantom, name: 'Voidshroud Phantom', detail: 'rift haunting', at: [{ id: ids.overlook, notes: 'Hunts the gantries' }] }]);
    // The cluster holds the overlook: the creature is found in it, and the place it is recorded at is named.
    const cluster = await item('place', ids.cluster);
    expect(cluster.creatures).toMatchObject([{ id: made.phantom, at: [{ id: ids.overlook, name: 'Rust-Bazaar Overlook' }] }]);
    expect((await item('place', made.elsewhere)).creatures).toEqual([]);
  });

  it('tells the agent where a creature is found and what is found at a place', async () => {
    writeFileSync(reply, JSON.stringify({ written: 'At the overlook.', sources: [], new: '', options: [], ask: '' }));
    await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'creature', id: made.phantom }, message: 'Where does it hunt?' });
    expect(JSON.parse(readFileSync(heard, 'utf8')).prompt).toContain(`FOUND AT: Rust-Bazaar Overlook [place:${ids.overlook}] (Hunts the gantries)`);
    await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'place', id: ids.cluster }, message: 'What lives here?' });
    expect(JSON.parse(readFileSync(heard, 'utf8')).prompt).toContain(`CREATURES FOUND HERE: Voidshroud Phantom [creature:${made.phantom}] (at Rust-Bazaar Overlook, inside here)`);
  });

  it('no longer shows a creature at a place once that is taken back', async () => {
    await request(app).delete(`/api/bestiary/surface/range/${made.range}`);
    expect((await item('creature', made.phantom)).found).toEqual([]);
    expect((await item('place', ids.cluster)).creatures).toEqual([]);
  });
});

describe('events that share a year, in the order their own dates give', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;
  const made = {};

  beforeAll(async () => {
    const add = async (key, title, date, parent = null) => {
      made[key] = (await request(app).post('/api/events').send({ projectId: U, title, date })).body.id;
      if (parent) await request(app).patch(`/api/events/${made[key]}`).send({ parentId: parent });
    };
    await add('glassing', 'The Glassing of the Port', 'Year 410');
    // Named so that the wording of their dates, and their titles, both sort them wrongly.
    await add('withdraw', 'A Fleet Withdraws', 'Year 410, fifth day', made.glassing);
    await add('ultimatum', 'The Ultimatum', 'Year 410, first day', made.glassing);
    await add('losses', 'Counting the Losses', 'Year 410, fourth day', made.glassing);
    await add('blockade', 'The Blockade Closes', 'Year 410, second day', made.glassing);
    await add('fire', 'The Fire', 'Year 410, third day', made.glassing);
    // Four with one date between them and nothing said of their order.
    await add('breach', 'The Breach of the Wall', 'Year 411');
    for (const name of ['Holding the Wall', 'Static', 'The Gate Falls']) await add(name, name, 'Year 411, the Hour of the Falling Star', made.breach);
  });

  it('draws them in the order the dates say, not the order of the dates\' wording', async () => {
    const { timeline } = await item('event', made.glassing);
    expect(timeline.events.map((e) => e.name)).toEqual(['The Ultimatum', 'The Blockade Closes', 'The Fire', 'Counting the Losses', 'A Fleet Withdraws']);
    expect(timeline.unordered).toEqual([]);
  });

  it('lets what is recorded as coming before what have the last word', async () => {
    // The fire is recorded as coming before the ultimatum, whatever the days say.
    await db.run('UPDATE timeline_events SET before_event_ids = ? WHERE id = ?', JSON.stringify([made.ultimatum]), made.fire);
    const { timeline } = await item('event', made.glassing);
    const names = timeline.events.map((e) => e.name);
    expect(names.indexOf('The Fire')).toBeLessThan(names.indexOf('The Ultimatum'));
    await db.run("UPDATE timeline_events SET before_event_ids = '[]' WHERE id = ?", made.fire);
  });

  it('says which years hold several events with no order recorded, and does not pretend to one', async () => {
    const { timeline } = await item('event', made.breach);
    expect(timeline.unordered).toEqual([411]);
    expect(timeline.events.map((e) => e.name)).toEqual(['Holding the Wall', 'Static', 'The Gate Falls']);
  });

  it('counts the events lying inside the ones drawn, so the list and the line add up', async () => {
    const whole = await item('timeline', 'all');
    expect(whole.timeline.events.length + whole.timeline.undated.length + whole.timeline.more).toBe(whole.timeline.total);
    expect((await item('event', made.glassing)).timeline.more).toBe(0);
  });

  it('lists them on the left in the same order the line draws them', async () => {
    const { body } = await request(app).get(`/api/universe-view/${U}/tree`);
    const glassing = body.groups.find((g) => g.kind === 'event').items.find((e) => e.id === made.glassing);
    expect(glassing.children.map((e) => e.name)).toEqual(['The Ultimatum', 'The Blockade Closes', 'The Fire', 'Counting the Losses', 'A Fleet Withdraws']);
  });
});

describe('making a faith, and the ties set on a record', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;
  const tie = (body) => request(app).post(`/api/universe-view/${U}/tie`).send(body);
  const made = {};

  beforeAll(async () => {
    made.guild = (await request(app).post('/api/factions').send({ projectId: U, name: 'The Lamp Guild' })).body.id;
  });

  it('makes a faith by name, a record of its own that the list shows', async () => {
    expect((await request(app).post(`/api/universe-view/${U}/faiths`).send({ name: '  ' })).status).toBe(400);
    const res = await request(app).post(`/api/universe-view/${U}/faiths`).send({ name: 'The Long Count' });
    expect(res.status).toBe(201);
    made.faith = res.body.id;
    const faith = await item('religion', made.faith);
    expect(faith).toMatchObject({ kind: 'religion', name: 'The Long Count', detail: 'faith', written: [], held: [] });
    const { body } = await request(app).get(`/api/universe-view/${U}/tree`);
    expect(body.groups.find((g) => g.kind === 'religion').items.map((f) => f.name)).toContain('The Long Count');
  });

  it('lets the conversation write a faith, as changes that are kept like any other', async () => {
    writeFileSync(reply, JSON.stringify({ written: '', sources: [], new: 'A creed of the convoys.', options: [], ask: '', next: '', changes: [
      { kind: 'religion', id: made.faith, field: 'beliefs', value: 'Every lamp is a soul still owed its passage.' },
      { kind: 'religion', id: made.faith, field: 'name', value: 'Not a field it may change' },
    ] }));
    const { body } = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView: { kind: 'religion', id: made.faith }, thread: [], message: 'Draft it' });
    expect(body.changes).toEqual([expect.objectContaining({ kind: 'religion', id: made.faith, field: 'beliefs', label: 'What it teaches', protected: false })]);
    const kept = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: body.changes, about: { kind: 'religion', id: made.faith } });
    expect(kept.status).toBe(200);
    expect((await item('religion', made.faith)).written).toEqual([{ label: 'What it teaches', value: 'Every lamp is a soul still owed its passage.' }]);
  });

  it('records who holds a faith, once however often it is said, and takes it back', async () => {
    const first = await tie({ type: 'follows', from: { kind: 'society', id: made.guild }, to: { kind: 'religion', id: made.faith } });
    expect(first.status).toBe(201);
    const again = await tie({ type: 'follows', from: { kind: 'society', id: made.guild }, to: { kind: 'religion', id: made.faith } });
    expect(again.body.id).toBe(first.body.id);
    expect((await item('religion', made.faith)).held).toEqual([{ tieId: first.body.id, kind: 'society', id: made.guild, name: 'The Lamp Guild' }]);
    // The Religions page lists it with who holds it; the society's own record shows the tie from its side.
    expect((await item('religions', 'all')).belief.faiths.find((f) => f.id === made.faith).held.map((h) => h.name)).toEqual(['The Lamp Guild']);
    expect((await item('society', made.guild)).ties).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'follows', outward: true, other: expect.objectContaining({ kind: 'religion', id: made.faith }) })]));
    // Following a faith is belief, not politics: it is not listed among the powers' standings.
    const politics = (await item('politics', 'all')).politics;
    expect([...politics.between, ...politics.withOthers].some((t) => t.type === 'follows')).toBe(false);
    await request(app).delete(`/api/universe-view/${U}/tie/${first.body.id}`);
    expect((await item('religion', made.faith)).held).toEqual([]);
  });

  it('records who rules a place and who contests it, on the place and on the Politics page', async () => {
    const rules = await tie({ type: 'rules', from: { kind: 'society', id: made.guild }, to: { kind: 'place', id: ids.cluster } });
    const contests = await tie({ type: 'contests', from: { kind: 'character', id: ids.mara }, to: { kind: 'place', id: ids.cluster } });
    expect([rules.status, contests.status]).toEqual([201, 201]);
    expect((await item('place', ids.cluster)).rule).toEqual({
      rules: [{ tieId: rules.body.id, kind: 'society', id: made.guild, name: 'The Lamp Guild' }],
      contests: [{ tieId: contests.body.id, kind: 'character', id: ids.mara, name: 'Mara Sunder' }],
    });
    const whole = await item('politics', 'all');
    expect(whole.politics.ruled).toEqual([expect.objectContaining({ id: ids.cluster, name: 'Nexus Prime', rules: [expect.objectContaining({ name: 'The Lamp Guild' })], contests: [expect.objectContaining({ name: 'Mara Sunder' })] })]);
    expect(whole.detail).toMatch(/^1 place with a ruler, /);
    await request(app).delete(`/api/universe-view/${U}/tie/${rules.body.id}`);
    await request(app).delete(`/api/universe-view/${U}/tie/${contests.body.id}`);
    expect((await item('politics', 'all')).politics.ruled).toEqual([]);
  });

  it('refuses a tie it is not for, an end that is not in this universe, and to take back any other kind of tie', async () => {
    expect((await tie({ type: 'rules', from: { kind: 'place', id: ids.cluster }, to: { kind: 'place', id: ids.overlook } })).status).toBe(400);
    expect((await tie({ type: 'sibling', from: { kind: 'character', id: ids.mara }, to: { kind: 'character', id: ids.lyra } })).status).toBe(400);
    expect((await tie({ type: 'rules', from: { kind: 'society', id: 'no-such-society' }, to: { kind: 'place', id: ids.cluster } })).status).toBe(404);
    // The guardian tie made when the tests were set up is the conversation's, not one of these.
    expect((await request(app).delete(`/api/universe-view/${U}/tie/tie-view-1`)).status).toBe(400);
    expect(await db.get('SELECT id FROM canon_relationships WHERE id = ?', 'tie-view-1')).toEqual({ id: 'tie-view-1' });
  });

  it('deletes a faith with the ties that say who holds it', async () => {
    const held = await tie({ type: 'follows', from: { kind: 'society', id: made.guild }, to: { kind: 'religion', id: made.faith } });
    expect((await request(app).delete(`/api/universe-view/${U}/faiths/${made.faith}`)).status).toBe(200);
    expect((await request(app).get(`/api/universe-view/${U}/item/religion/${made.faith}`)).status).toBe(404);
    expect(await db.get('SELECT id FROM canon_relationships WHERE id = ?', held.body.id)).toBeFalsy();
    expect((await request(app).delete(`/api/universe-view/${U}/faiths/${made.faith}`)).status).toBe(404);
  });

  it("shows a technology's Kind without the category it is filed under", async () => {
    const tech = (await request(app).post('/api/technologies').send({ projectId: U, name: 'Orbital Lance', classification: 'kinetic strike' })).body.id;
    await request(app).post(`/api/universe-view/${U}/shelf/${tech}`).send({ shelf: 'weapon' });
    const lance = await item('technology', tech);
    expect(lance).toMatchObject({ category: 'weapon', detail: 'kinetic strike' });
    expect(lance.written.find((f) => f.label === 'Kind')).toEqual({ label: 'Kind', value: 'kinetic strike' });
    // A technology whose Kind is only its category has no Kind of its own to show.
    const bare = (await request(app).post('/api/technologies').send({ projectId: U, name: 'Field Suture' })).body.id;
    await request(app).post(`/api/universe-view/${U}/shelf/${bare}`).send({ shelf: 'medicine' });
    expect((await item('technology', bare)).written.some((f) => f.label === 'Kind')).toBe(false);
  });
});


describe('a planned length for a story', () => {
  const kept = async (id = ids.story) => (await request(app).get(`/api/universe-view/${U}/movement/${id}`)).body;
  const plan = (chapters, id = ids.story) => request(app).put(`/api/universe-view/${U}/length/${id}`).send({ chapters });
  const choose = (key) => request(app).put(`/api/universe-view/${U}/structure/${ids.story}`).send({ key });
  const beatOf = (body, key) => body.structure.beats.find((b) => b.key === key);
  const say = async (inView) => {
    writeFileSync(reply, JSON.stringify({ written: 'It is recorded.', sources: [], new: '', options: [], ask: '', next: '' }));
    await request(app).post(`/api/universe-view/${U}/converse`).send({ inView, thread: [], message: 'How is it paced?' });
    return JSON.parse(readFileSync(heard, 'utf8')).prompt;
  };

  it('has none at first, is set in chapters, and is kept with the story beside the rest of its shape', async () => {
    expect((await kept()).planned).toBeNull();
    const set = await plan(8);
    expect(set.status).toBe(200);
    expect(set.body.planned).toBe(8);
    expect((await kept()).planned).toBe(8);
    expect((await request(app).get(`/api/universe-view/${U}/item/story/${ids.story}`)).body).toMatchObject({ planned: 8, seed: 'A child counts the lamps.', decisions: ['A countdown.'] });
    // The drawing kept with it is untouched.
    expect(set.body.movement).toMatchObject({ question: 'Will Lyra count the last lamp?' });
  });

  it('refuses fewer chapters than it has, anything that is not a whole number of chapters, and a story not in this universe', async () => {
    const few = await plan(1);
    expect(few.status).toBe(400);
    expect(few.body.error).toBe('It already has 2 chapters. Plan at least that many.');
    expect((await plan(2.5)).status).toBe(400);
    expect((await plan('eight')).status).toBe(400);
    expect((await plan(0)).status).toBe(400);
    expect((await plan(8, 'no-such-story')).status).toBe(404);
    expect((await kept()).planned).toBe(8);
  });

  it('says of each beat, against it, the chapter it usually falls in and whether it is carried early or late', async () => {
    const chosen = await choose('three_act');
    // Placed earlier on: the inciting incident and the midpoint, both on the second chapter of the two there are.
    expect(beatOf(chosen.body, 'midpoint')).toMatchObject({ chapter: 2, usual: { from: 4, to: 5 }, timing: 'early', due: null });
    expect(beatOf(chosen.body, 'inciting')).toMatchObject({ chapter: 2, usual: { from: 1, to: 2 }, timing: 'usual' });
    expect(beatOf(chosen.body, 'setup')).toMatchObject({ chapter: null, usual: { from: 1, to: 1 }, timing: null, due: 'passed' });
    expect(beatOf(chosen.body, 'climax')).toMatchObject({ chapter: null, usual: { from: 7, to: 8 }, due: 'ahead' });
    expect(chosen.body.structure.planned).toBe(8);
  });

  it('tells the conversation the planned length and what falls early, of a story and of a chapter of it', async () => {
    const story = await say({ kind: 'story', id: ids.story });
    expect(story).toContain('The author plans it at 8 chapters; it has 2 so far, so 6 are still to come; 2 of the 8 beats are placed on a chapter.');
    expect(story).toMatch(/Midpoint \[beat:midpoint\]: [^\n]*Usually about halfway \(chapters 4 to 5 of 8\)\. Carried by: chapter 2, "The second night", placed by the author, EARLIER than usual\./);
    expect(story).toMatch(/use those, and do not work\s+them out again/);
    expect(await say({ kind: 'chapter', id: ids.ch2 })).toContain('The author plans it at 8 chapters; it has 2 so far, so 6 are still to come');
    // With no structure, the length is still said of the story.
    await choose(null);
    expect(await say({ kind: 'story', id: ids.story })).toContain('THE AUTHOR PLANS IT AT 8 CHAPTERS; it has 2 so far, so 6 are still to come.');
  });

  it('is never fewer than the chapters there are, and is each work\'s own: a telling has its own length', async () => {
    await plan(2);
    expect((await kept()).planned).toBe(2);
    const third = (await request(app).post(`/api/derivatives/surface/${ids.story}/parts`).send({ title: 'The third night' })).body.id;
    // A chapter was added past the length planned: the plan grows with the story.
    expect((await kept()).planned).toBe(3);
    await request(app).delete(`/api/derivatives/${third}`);
    expect((await kept(ids.telling)).planned).toBeNull();
    expect((await plan(6, ids.telling)).body.planned).toBe(6);
    expect((await kept()).planned).toBe(2);
    await plan(null, ids.telling);
  });

  it('is unset again, and then nothing is judged or said of it', async () => {
    const none = await plan(null);
    expect(none.status).toBe(200);
    expect(none.body.planned).toBeNull();
    await choose('three_act');
    const body = await kept();
    expect(body.structure.planned).toBeNull();
    expect(body.structure.beats.every((b) => b.usual === null && b.timing === null && b.due === null)).toBe(true);
    expect(await say({ kind: 'story', id: ids.story })).not.toMatch(/The author plans it|THE AUTHOR PLANS IT/);
    await choose(null);
  });
});

describe("a story's plan: the arc it follows, read on the story", () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;
  const setPlan = (arcId, id = ids.story) => request(app).put(`/api/universe-view/${U}/plan/${id}`).send({ arcId });
  const addAct = (id = ids.story) => request(app).post(`/api/universe-view/${U}/plan/${id}/acts`).send({});
  const placeIn = (chapterId, actId) => request(app).put(`/api/universe-view/${U}/chapter/${chapterId}/act`).send({ actId });
  const converse = async (inView, answer) => {
    writeFileSync(reply, JSON.stringify({ written: 'It is recorded.', sources: [], new: '', options: [], ask: '', next: '', ...answer }));
    const { body } = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView, thread: [], message: 'Work on the plan with me.' });
    return { body, prompt: JSON.parse(readFileSync(heard, 'utf8')).prompt };
  };
  const plan = {};

  it('has none at first, and says which plans there are to follow', async () => {
    const story = await item('story', ids.story);
    expect(story.plan).toBeNull();
    expect(story.plans).toEqual([]);
    // Nothing is said of a plan to the conversation until the story has one.
    expect((await converse({ kind: 'story', id: ids.story })).prompt).not.toMatch(/THE STORY'S PLAN/);
  });

  it('starts a plan of its own, named for the story, and adds acts to it', async () => {
    const started = await setPlan('new');
    expect(started.status).toBe(200);
    plan.id = started.body.arcId;
    expect((await item('story', ids.story)).plan).toMatchObject({ id: plan.id, title: 'The Lamp-Counter', brief: '', throughline: '', keptOut: [], acts: [], loose: [1, 2], sharedWith: [] });
    plan.one = (await addAct()).body;
    plan.two = (await addAct()).body;
    expect(plan.one.number).toBe(1);
    expect(plan.two.number).toBe(2);
    const story = await item('story', ids.story);
    expect(story.plan.acts.map((a) => [a.number, a.title, a.beats, a.chapters])).toEqual([[1, '', [], []], [2, '', [], []]]);
    // The plans to follow say whose each is.
    expect(story.plans).toEqual([{ id: plan.id, title: 'The Lamp-Counter', followedBy: ['The Lamp-Counter'] }]);
  });

  it('places a chapter in an act, shown on the story and on the chapter, without marking the drawing out of date', async () => {
    const stale = (await request(app).get(`/api/universe-view/${U}/movement/${ids.story}`)).body.stale;
    expect((await placeIn(ids.ch1, plan.one.id)).status).toBe(200);
    const story = await item('story', ids.story);
    expect(story.plan.acts[0].chapters).toEqual([1]);
    expect(story.plan.loose).toEqual([2]);
    expect(await item('chapter', ids.ch1)).toMatchObject({ actId: plan.one.id, act: 'Act 1', plan: { id: plan.id } });
    expect(await item('chapter', ids.ch2)).toMatchObject({ actId: null, act: null });
    expect((await request(app).get(`/api/universe-view/${U}/movement/${ids.story}`)).body.stale).toBe(stale);
  });

  it('refuses an act of another plan, a plan of another universe, and an act where there is no plan', async () => {
    expect((await placeIn(ids.ch2, 'no-such-act')).status).toBe(400);
    expect((await placeIn('no-such-chapter', plan.one.id)).status).toBe(404);
    expect((await setPlan('no-such-plan')).status).toBe(400);
    expect((await setPlan('new', 'no-such-story')).status).toBe(404);
    expect((await addAct(ids.telling)).status).toBe(409);
    expect((await item('story', ids.story)).plan.id).toBe(plan.id);
  });

  it('lets the conversation write the plan: its words, what is kept out, and an act with its beats, as changes to keep', async () => {
    const { body, prompt } = await converse({ kind: 'story', id: ids.story }, { changes: [
      { kind: 'arc', id: plan.id, field: 'throughline', value: 'Counting is how she keeps what she cannot hold.' },
      { kind: 'arc', id: plan.id, field: 'out_of_scope', value: '- The lamps are never explained.\n- No adult counts with her.' },
      { kind: 'act', id: plan.one.id, field: 'title', value: 'The count begins' },
      { kind: 'act', id: plan.one.id, field: 'beats', value: 'She counts two hundred and twelve.\n\nOne lamp is missing.' },
      { kind: 'act', id: 'no-such-act', field: 'summary', value: 'Not an act of this universe.' },
      { kind: 'arc', id: plan.id, field: 'title', value: 'Not a field it may change' },
    ] });
    // It is told what it may change of a plan, and that a list takes one item on each line.
    expect(prompt).toMatch(/ {2}arc: description \(In brief\), throughline \(Throughline\), out_of_scope \(Kept out of it\)/);
    expect(prompt).toMatch(/ {2}act: title \(Title\), span \(Where it falls\), summary \(What it does\), beats \(Its beats\)/);
    expect(prompt).toContain('takes one item on each line');
    expect(body.changes).toEqual([
      expect.objectContaining({ kind: 'arc', id: plan.id, field: 'throughline', label: 'Throughline', name: 'The Lamp-Counter', before: '' }),
      expect.objectContaining({ kind: 'arc', field: 'out_of_scope', label: 'Kept out of it', before: '' }),
      expect.objectContaining({ kind: 'act', id: plan.one.id, field: 'title', label: 'Title', name: 'Act 1 (The Lamp-Counter)', before: '' }),
      expect.objectContaining({ kind: 'act', field: 'beats', label: 'Its beats', before: '' }),
    ]);
    // A plan and its acts have no page: they are never offered as something to open.
    expect(body.sources).toEqual([]);

    const kept = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: body.changes, about: { kind: 'story', id: ids.story } });
    expect(kept.status).toBe(200);
    expect(kept.body.kept.count).toBe(4);
    plan.kept = kept.body.kept.id;
    expect((await item('story', ids.story)).plan).toMatchObject({
      throughline: 'Counting is how she keeps what she cannot hold.',
      // A list is kept as its items, whatever marks the lines were written with.
      keptOut: ['The lamps are never explained.', 'No adult counts with her.'],
      acts: [{ title: 'The count begins', beats: ['She counts two hundred and twelve.', 'One lamp is missing.'], chapters: [1] }, { title: '' }],
    });
    expect(JSON.parse((await db.get('SELECT out_of_scope FROM story_arcs WHERE id = ?', plan.id)).out_of_scope)).toEqual(['The lamps are never explained.', 'No adult counts with her.']);
  });

  it('tells the conversation the plan of the story in view, and the act the chapter in view serves', async () => {
    const story = (await converse({ kind: 'story', id: ids.story })).prompt;
    expect(story).toContain(`THE STORY'S PLAN, "The Lamp-Counter" [arc:${plan.id}]: the author's own plan for it, which the writing is held to.`);
    expect(story).toContain('Throughline (what it is about underneath what happens): Counting is how she keeps what she cannot hold.');
    expect(story).toMatch(/KEPT OUT OF IT\. Hold to these:[^\n]*\n {2}- The lamps are never explained\.\n {2}- No adult counts with her\./);
    expect(story).toContain(`  Act 1, The count begins [act:${plan.one.id}]; chapters placed in it: 1.`);
    expect(story).toMatch(/ {4}Its beats:\n {6}- She counts two hundred and twelve\.\n {6}- One lamp is missing\./);
    expect(story).toContain(`  Act 2 [act:${plan.two.id}]; no chapter placed in it yet.`);
    expect(story).toContain('Chapters placed in no act: 2.');
    expect(story).toContain('The story in view has a plan of the author\'s own');
    const chapter = (await converse({ kind: 'chapter', id: ids.ch1 })).prompt;
    expect(chapter).toContain('THE CHAPTER IN VIEW IS IN ACT 1, THE COUNT BEGINS: what it does and its beats, above, are what this chapter serves.');
    expect((await converse({ kind: 'chapter', id: ids.ch2 })).prompt).not.toMatch(/THE CHAPTER IN VIEW IS IN ACT/);
    // What is asked about a place is as short as it was.
    expect((await converse({ kind: 'place', id: ids.cluster })).prompt).not.toMatch(/THE STORY'S PLAN|plan of the author's own/);
  });

  it('undoes a keep of the plan, a list going back to the items it had', async () => {
    const again = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: [
      { kind: 'arc', id: plan.id, field: 'out_of_scope', value: 'The lamps are never explained.', before: 'The lamps are never explained.\nNo adult counts with her.' },
    ] });
    expect(again.status).toBe(200);
    expect((await item('story', ids.story)).plan.keptOut).toEqual(['The lamps are never explained.']);
    expect((await request(app).post(`/api/universe-view/${U}/keep/${again.body.kept.id}/undo`).send({})).body).toEqual({ undone: 1, leftAsIs: [] });
    expect((await item('story', ids.story)).plan.keptOut).toEqual(['The lamps are never explained.', 'No adult counts with her.']);
    // A change shown against words that have since changed is refused, as for any record.
    const stale = await request(app).post(`/api/universe-view/${U}/keep`).send({ changes: [{ kind: 'act', id: plan.one.id, field: 'beats', value: 'One beat.', before: 'Something else' }] });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/Act 1, The count begins \(The Lamp-Counter\): its beats changed since you saw it/);
  });

  it('gives a telling made of the story the same plan, and says on each who shares it', async () => {
    const made = await request(app).post('/api/derivatives').send({ projectId: U, type: 'campaign', title: 'The Lamp-Counter: Campaign', adaptedFromId: ids.story, audience: 'pg', metadata: { adaptation: 'Let the players keep the count.' } });
    expect(made.status).toBe(201);
    plan.campaign = made.body.id;
    expect((await item('story', plan.campaign)).plan).toMatchObject({ id: plan.id, sharedWith: [{ id: ids.story, title: 'The Lamp-Counter' }] });
    expect((await item('story', ids.story)).plan.sharedWith).toEqual([expect.objectContaining({ id: plan.campaign, type: 'campaign' })]);
    expect((await converse({ kind: 'story', id: ids.story })).prompt).toContain('It is shared with "The Lamp-Counter: Campaign": a change to it changes it for them too.');
  });

  it('follows no plan when told to, its chapters keeping their acts for when it follows it again', async () => {
    expect((await setPlan(null)).status).toBe(200);
    const none = await item('story', ids.story);
    expect(none.plan).toBeNull();
    // It has words and acts, so it stays for the campaign that still follows it and to be followed again.
    expect(none.plans).toEqual([{ id: plan.id, title: 'The Lamp-Counter', followedBy: ['The Lamp-Counter: Campaign'] }]);
    expect(await item('chapter', ids.ch1)).toMatchObject({ actId: null, plan: null });
    expect((await setPlan(plan.id)).status).toBe(200);
    expect((await item('story', ids.story)).plan.acts[0].chapters).toEqual([1]);
  });

  it('takes back what was started by mistake: an empty act is removed, and a plan that is only a name goes when it is left', async () => {
    const extra = (await addAct()).body;
    expect((await item('story', ids.story)).plan.acts).toHaveLength(3);
    expect((await request(app).delete(`/api/universe-view/${U}/plan/${ids.story}/acts/${extra.id}`)).status).toBe(200);
    expect((await item('story', ids.story)).plan.acts).toHaveLength(2);
    // An act with words, or with a chapter placed in it, is not removed here.
    const kept = await request(app).delete(`/api/universe-view/${U}/plan/${ids.story}/acts/${plan.one.id}`);
    expect(kept.status).toBe(409);
    expect((await request(app).delete(`/api/universe-view/${U}/plan/${ids.story}/acts/no-such-act`)).status).toBe(404);
    // A plan started on the telling by mistake, with nothing written of it, goes when the telling leaves it.
    const started = await setPlan('new', ids.telling);
    const mistaken = started.body.arcId;
    expect((await item('story', ids.story)).plans.map((x) => x.id)).toContain(mistaken);
    const left = await setPlan(null, ids.telling);
    expect(left.body).toEqual({ arcId: null, removed: true });
    expect((await item('story', ids.story)).plans.map((x) => x.id)).not.toContain(mistaken);
    // The story's own plan, which has words and acts, was never at risk.
    expect((await item('story', ids.story)).plan.id).toBe(plan.id);
  });

  it('lets a part of a telling be set against the chapter it retells, or against none, and refuses what is not the story\'s', async () => {
    const parts = (await item('story', plan.campaign)).telling.parts;
    const retells = (partId, chapterId) => request(app).put(`/api/universe-view/${U}/chapter/${partId}/retells`).send({ chapterId });
    expect((await retells(parts[0].id, null)).status).toBe(200);
    const unlinked = await item('story', plan.campaign);
    expect(unlinked.telling.parts[0].retells).toBeNull();
    expect(unlinked.telling.leftOut.map((c) => c.id)).toEqual([ids.ch1]);
    // The story's chapters are given, to choose from.
    expect(unlinked.telling.chapters.map((c) => c.id)).toEqual([ids.ch1, ids.ch2]);
    expect(await item('chapter', parts[0].id)).toMatchObject({ tellingOf: { id: ids.story, name: 'The Lamp-Counter' }, retells: null });
    expect((await retells(parts[0].id, ids.ch1)).status).toBe(200);
    expect(await item('chapter', parts[0].id)).toMatchObject({ retells: { id: ids.ch1, number: 1, title: 'Two hundred and twelve' } });
    expect((await item('story', plan.campaign)).telling.leftOut).toEqual([]);
    // Not a chapter of the story it retells; and a chapter of a story that is no telling retells nothing.
    expect((await retells(parts[0].id, parts[1].id)).status).toBe(400);
    expect((await retells(ids.ch1, ids.ch2)).status).toBe(409);
    expect((await retells('no-such-part', ids.ch1)).status).toBe(404);
    expect(await item('chapter', ids.ch1)).toMatchObject({ tellingOf: null, retells: null });
    const { prompt } = await converse({ kind: 'chapter', id: parts[0].id });
    expect(prompt).toContain(`That is a telling of "The Lamp-Counter" [story:${ids.story}]. This part retells its chapter 1, "Two hundred and twelve" [chapter:${ids.ch1}].`);
  });

  it('shows a telling what it is made of against the story: the parts that retell a chapter, its own, and what it leaves out', async () => {
    const campaign = await item('story', plan.campaign);
    expect(campaign).toMatchObject({ form: 'Tabletop campaign', partsWord: 'sessions' });
    expect(campaign.telling).toMatchObject({
      of: { id: ids.story, name: 'The Lamp-Counter' }, form: 'Tabletop campaign', audience: 'PG', asked: 'Let the players keep the count.', partWord: 'session', partsWord: 'sessions', leftOut: [],
    });
    // Made with a part for each chapter, each retelling that chapter and placed in the same act.
    expect(campaign.telling.parts).toEqual([
      expect.objectContaining({ number: 1, title: 'Two hundred and twelve', written: false, retells: { id: ids.ch1, number: 1, title: 'Two hundred and twelve' } }),
      expect.objectContaining({ number: 2, title: 'The second night', retells: expect.objectContaining({ id: ids.ch2 }) }),
    ]);
    expect(campaign.plan.acts[0].chapters).toEqual([1]);
    // A part added to the telling is its own; a chapter added to the story is one the telling leaves out.
    await request(app).post(`/api/derivatives/surface/${plan.campaign}/parts`).send({ title: 'The players choose' });
    const third = (await request(app).post(`/api/derivatives/surface/${ids.story}/parts`).send({ title: 'The third night' })).body.id;
    const after = (await item('story', plan.campaign)).telling;
    expect(after.parts[2]).toMatchObject({ number: 3, title: 'The players choose', retells: null });
    expect(after.leftOut).toEqual([{ id: third, number: 3, title: 'The third night' }]);
    // The story itself is no telling; the telling made before the story had chapters has no parts at all.
    expect((await item('story', ids.story)).telling).toBeNull();
    expect((await item('story', ids.telling)).telling).toMatchObject({ form: 'Graphic novel', audience: '', asked: '', parts: [] });
    const { prompt } = await converse({ kind: 'story', id: plan.campaign });
    expect(prompt).toContain(`IT IS A TELLING OF "The Lamp-Counter" [story:${ids.story}] AS TABLETOP CAMPAIGN, for PG.`);
    expect(prompt).toContain('What the author asked of this telling, which it is held to: Let the players keep the count.');
    expect(prompt).toContain('Its sessions that retell a chapter of the story: 1 (chapter 1), 2 (chapter 2).');
    expect(prompt).toContain('Its sessions set against no one chapter of the story (its own, or not yet linked to the chapter each retells): 3. The players choose.');
    expect(prompt).toContain('Chapters of the story it has no session for: 3. The third night.');
    await request(app).delete(`/api/derivatives/${third}`);
  });

  it('lists every work for the page Stories opens on: its form, how far it is written, what it retells and what retells it', async () => {
    const page = await item('works', 'all');
    expect(page).toMatchObject({ kind: 'works', id: 'all', name: 'Stories', detail: '1 work of its own, 2 tellings' });
    const story = page.works.find((x) => x.id === ids.story);
    expect(story).toMatchObject({ title: 'The Lamp-Counter', type: 'story', form: 'Story', parts: 2, written: 2, partWord: 'chapter', partsWord: 'chapters', retells: null, brief: 'Lyra counts lamps.' });
    expect(story.tellings.map((t) => [t.id, t.form])).toEqual([[ids.telling, 'Graphic novel'], [plan.campaign, 'Tabletop campaign']]);
    expect(page.works.find((x) => x.id === plan.campaign)).toMatchObject({ form: 'Tabletop campaign', audience: 'PG', parts: 3, written: 0, partsWord: 'sessions', retells: { id: ids.story, title: 'The Lamp-Counter' }, tellings: [] });
    const { prompt } = await converse({ kind: 'works', id: 'all' });
    expect(prompt).toContain('EVERY WORK IN THIS UNIVERSE');
    expect(prompt).toContain(`  - "The Lamp-Counter" [story:${ids.story}], story: 2 chapters, 2 written; retold as graphic novel, tabletop campaign. Lyra counts lamps.`);
    expect(prompt).toContain(`  - "The Lamp-Counter: Campaign" [story:${plan.campaign}], tabletop campaign, for PG: 3 sessions, 0 written; a telling of "The Lamp-Counter"`);
    // Put back: the campaign goes, and the story follows no plan, as the tests after this expect.
    await request(app).delete(`/api/derivatives/${plan.campaign}`);
    await setPlan(null);
  });
});

describe('the conversation places a beat and adds an act, as changes to keep', () => {
  const item = async (kind, id) => (await request(app).get(`/api/universe-view/${U}/item/${kind}/${id}`)).body;
  const movement = async () => (await request(app).get(`/api/universe-view/${U}/movement/${ids.story}`)).body;
  const beatOf = (body, key) => body.structure.beats.find((b) => b.key === key);
  const converse = async (inView, changes) => {
    writeFileSync(reply, JSON.stringify({ written: 'It is recorded.', sources: [], new: '', options: [], ask: '', next: '', changes }));
    const { body } = await request(app).post(`/api/universe-view/${U}/converse`).send({ inView, thread: [], message: 'Place it.' });
    return { body, prompt: JSON.parse(readFileSync(heard, 'utf8')).prompt };
  };
  const keep = (changes) => request(app).post(`/api/universe-view/${U}/keep`).send({ changes, about: { kind: 'story', id: ids.story } });
  const undo = (id) => request(app).post(`/api/universe-view/${U}/keep/${id}/undo`).send({});
  const S = () => `story:${ids.story}`;
  const made = {};

  beforeAll(async () => {
    // The story follows Three-act (the inciting incident and the midpoint are on its second chapter, from earlier) and its own plan.
    await request(app).put(`/api/universe-view/${U}/structure/${ids.story}`).send({ key: 'three_act' });
    made.plan = (await item('story', ids.story)).plans[0].id;
    await request(app).put(`/api/universe-view/${U}/plan/${ids.story}`).send({ arcId: made.plan });
    made.acts = (await item('story', ids.story)).plan.acts.length;
  });

  it('is told how, with the beats\' keys, and shows each change against what it replaces', async () => {
    const { body, prompt } = await converse({ kind: 'story', id: ids.story }, [
      { beat: { story: S(), beat: 'climax', chapter: 2, how: 'the last lamp' } },
      { beat: { story: S(), beat: 'midpoint', chapter: 1 } },
      { beat: { story: S(), beat: 'setup', chapter: 9 } },
      { beat: { story: S(), beat: 'no_such_beat', chapter: 1 } },
      { act: { story: S(), title: 'The last lamp', summary: 'She counts one more than there are.', beats: ['The count is wrong.', 'She tells no one.'] } },
      { act: { story: `story:${ids.telling}`, title: 'A telling with no plan' } },
    ]);
    expect(prompt).toContain('FOR THE STORY IN VIEW, "changes" may also hold:');
    expect(prompt).toContain(`{"beat": {"story": "story:${ids.story}"`);
    expect(prompt).toContain(`{"act": {"story": "story:${ids.story}"`);
    expect(prompt).toContain('- Midpoint [beat:midpoint]:');
    expect(prompt).toMatch(/place it yourself with a beat change/);
    expect(prompt).toMatch(/add it with an act change/);
    expect(body.changes).toEqual([
      expect.objectContaining({ kind: 'beat', id: `${ids.story}:climax`, name: 'The Lamp-Counter', label: 'Climax, in Three-act: the chapter that carries it', before: '', value: 'Chapter 2: The second night', protected: false }),
      expect.objectContaining({ kind: 'beat', id: `${ids.story}:midpoint`, before: 'Chapter 2: The second night', value: 'Chapter 1: Two hundred and twelve' }),
      expect.objectContaining({ kind: 'newact', name: 'The Lamp-Counter', label: 'A new act, after its last', before: '', value: 'The last lamp\nShe counts one more than there are.\n- The count is wrong.\n- She tells no one.' }),
    ]);
    made.changes = body.changes;
  });

  it('keeps them: the beats are on their chapters as the author\'s, and the act is in the plan', async () => {
    const kept = await keep(made.changes);
    expect(kept.status).toBe(200);
    expect(kept.body.kept.count).toBe(3);
    made.kept = kept.body.kept.id;
    const now = await movement();
    expect(beatOf(now, 'climax')).toMatchObject({ chapter: 2, by: 'author', how: 'the last lamp' });
    expect(beatOf(now, 'midpoint')).toMatchObject({ chapter: 1, by: 'author' });
    const plan = (await item('story', ids.story)).plan;
    expect(plan.acts).toHaveLength(made.acts + 1);
    expect(plan.acts.at(-1)).toMatchObject({ number: made.acts + 1, title: 'The last lamp', summary: 'She counts one more than there are.', beats: ['The count is wrong.', 'She tells no one.'], chapters: [] });
    // Asked again, a beat already where it was asked is no change.
    const again = await converse({ kind: 'story', id: ids.story }, [{ beat: { story: S(), beat: 'climax', chapter: 2 } }]);
    expect(again.body.changes).toEqual([]);
  });

  it('takes a beat off its chapter, and undoes that', async () => {
    const { body } = await converse({ kind: 'chapter', id: ids.ch2 }, [{ beat: { story: S(), beat: 'climax', chapter: 0 } }]);
    expect(body.changes).toEqual([expect.objectContaining({ kind: 'beat', before: 'Chapter 2: The second night', value: '' })]);
    const off = await keep(body.changes);
    expect(off.status).toBe(200);
    expect(beatOf(await movement(), 'climax')).toMatchObject({ chapter: null, by: null });
    expect((await undo(off.body.kept.id)).body).toEqual({ undone: 1, leftAsIs: [] });
    expect(beatOf(await movement(), 'climax')).toMatchObject({ chapter: 2, by: 'author' });
  });

  it('refuses a beat whose chapter changed since the author saw it, and keeps nothing', async () => {
    const stale = await keep([{ ...made.changes[1], before: 'Chapter 2: The second night', placing: { story: S(), beat: 'midpoint', chapter: 2, how: '' } }]);
    expect(stale.status).toBe(409);
    expect(stale.body.error).toMatch(/changed since you saw it/);
    expect(beatOf(await movement(), 'midpoint').chapter).toBe(1);
  });

  it('undoes the keep: the beats go back to where they were, and the act goes', async () => {
    expect((await undo(made.kept)).body).toEqual({ undone: 3, leftAsIs: [] });
    const now = await movement();
    expect(beatOf(now, 'climax')).toMatchObject({ chapter: null });
    expect(beatOf(now, 'midpoint')).toMatchObject({ chapter: 2 });
    expect((await item('story', ids.story)).plan.acts).toHaveLength(made.acts);
  });

  it('puts a beat back exactly as it was placed: the chapter, the words for how it carries it, and who placed it', async () => {
    // The collaborator places the resolution on the first chapter, in its own words.
    writeFileSync(reply, JSON.stringify({ beats: [{ beat: 'resolution', chapter: 1, how: 'the lamps are counted' }] }));
    await request(app).post(`/api/universe-view/${U}/structure/${ids.story}/place`).send({});
    expect(beatOf(await movement(), 'resolution')).toMatchObject({ chapter: 1, by: 'agent', how: 'the lamps are counted' });
    const { body } = await converse({ kind: 'story', id: ids.story }, [{ beat: { story: S(), beat: 'resolution', chapter: 2, how: 'she stops counting' } }]);
    const moved = await keep(body.changes);
    expect(beatOf(await movement(), 'resolution')).toMatchObject({ chapter: 2, by: 'author', how: 'she stops counting' });
    expect((await undo(moved.body.kept.id)).body).toEqual({ undone: 1, leftAsIs: [] });
    expect(beatOf(await movement(), 'resolution')).toMatchObject({ chapter: 1, by: 'agent', how: 'the lamps are counted' });
  });

  it('keeps a beat only on the chapter the author was shown, by name', async () => {
    const { body } = await converse({ kind: 'story', id: ids.story }, [{ beat: { story: S(), beat: 'climax', chapter: 2 } }]);
    expect(body.changes).toEqual([expect.objectContaining({ kind: 'beat', value: 'Chapter 2: The second night' })]);
    // A chapter that has since taken that number under another name is not the one they were shown.
    const other = await keep([{ ...body.changes[0], value: 'Chapter 2: A night that came later' }]);
    expect(other.status).toBe(409);
    expect(other.body.error).toMatch(/its chapters changed since you saw it/);
    expect(beatOf(await movement(), 'climax').chapter).toBeNull();
  });

  it('adds an act only once, and to a protected plan only when the author, shown that, chooses to', async () => {
    const act = { story: S(), title: 'The count resumes', summary: 'She starts again from one.' };
    await db.run('UPDATE story_arcs SET is_protected = true WHERE id = ?', made.plan);
    const { body } = await converse({ kind: 'story', id: ids.story }, [{ act }]);
    expect(body.changes).toEqual([expect.objectContaining({ kind: 'newact', protected: true })]);
    // Sent as if it had not been shown as protected, nothing is kept.
    const locked = await keep([{ ...body.changes[0], protected: false }]);
    expect(locked.status).toBe(409);
    expect(locked.body.error).toMatch(/The Lamp-Counter is protected/);
    expect((await item('story', ids.story)).plan.acts).toHaveLength(made.acts);
    const chosen = await keep(body.changes);
    expect(chosen.status).toBe(200);
    await db.run('UPDATE story_arcs SET is_protected = false WHERE id = ?', made.plan);
    expect((await item('story', ids.story)).plan.acts).toHaveLength(made.acts + 1);
    // Asked for again it is no change, however its title is cased; kept again, the plan still has it once.
    expect((await converse({ kind: 'story', id: ids.story }, [{ act: { ...act, title: 'the count resumes ' } }])).body.changes).toEqual([]);
    expect((await keep(body.changes)).body.kept.count).toBe(0);
    expect((await item('story', ids.story)).plan.acts).toHaveLength(made.acts + 1);
    expect((await undo(chosen.body.kept.id)).body).toEqual({ undone: 1, leftAsIs: [] });
    expect((await item('story', ids.story)).plan.acts).toHaveLength(made.acts);
  });

  it('leaves an act that has been worked on since it was added, and says so', async () => {
    const { body } = await converse({ kind: 'story', id: ids.story }, [{ act: { story: S(), title: 'A fourth act' } }]);
    const kept = await keep(body.changes);
    expect(kept.status).toBe(200);
    const added = (await item('story', ids.story)).plan.acts.at(-1);
    await request(app).put(`/api/universe-view/${U}/chapter/${ids.ch2}/act`).send({ actId: added.id });
    expect((await undo(kept.body.kept.id)).body).toEqual({ undone: 0, leftAsIs: ['The Lamp-Counter: the act added'] });
    expect((await item('story', ids.story)).plan.acts.at(-1)).toMatchObject({ title: 'A fourth act', chapters: [2] });
    // Put back: the chapter out of the act, the story on no structure and no plan.
    await request(app).put(`/api/universe-view/${U}/chapter/${ids.ch2}/act`).send({ actId: null });
    await request(app).put(`/api/universe-view/${U}/structure/${ids.story}`).send({ key: null });
    await request(app).put(`/api/universe-view/${U}/plan/${ids.story}`).send({ arcId: null });
  });
});
