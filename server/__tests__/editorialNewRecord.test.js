/**
 * Every surface that holds records can start one, the same way.
 *
 * Four of them could not. The cast, the bestiary, societies and the timeline
 * could read, arrange, filter and rewrite what they held, and offered no way
 * to add to it -- so a universe's sixty-six characters all had to arrive from
 * somewhere else, and an empty bestiary said "Creatures recorded for this
 * universe will appear here" without saying how one gets recorded.
 *
 * This check is two rules at once, and the second is the one that lasts:
 * the surfaces have the control, AND the control is one component. Four
 * hand-rolled name forms would have been four slightly different answers to
 * "what does creating a thing ask for", which is how these tabs drifted apart
 * the last three times.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const editorial = path.join(here, '..', '..', 'src', 'editorial');
const pagesDir = path.join(editorial, 'pages');
const CONTROL = path.join(editorial, 'components', 'NewRecord.tsx');
// Works starts one two ways -- adapting a work or from scratch -- and asks for
// a form and an audience, so it has a control of its own: the same dialog, in
// the same classes, not a form written into the page.
const WORK_CONTROL = path.join(editorial, 'components', 'NewWork.tsx');
const USES = /from '\.\.\/components\/New(Record|Work)'/;

/** The surfaces that hold records of their own, and what each one starts. */
const SURFACES = {
  'Characters.tsx': 'createCharacter',
  'Bestiary.tsx': 'createCreature',
  'Societies.tsx': 'createSociety',
  'Timeline.tsx': 'createEvent',
  'Technologies.tsx': 'createTechnology',
  'Arcs.tsx': 'createArc',
  'Works.tsx': 'createWork',
  // Nested: this one also creates inside an existing place, down in the tree
  // where you can see what you are putting it in. The masthead control makes
  // the one at the top of the tree.
  'Geography.tsx': 'createPlace',
};

describe('a surface can start a record', () => {
  it('knows about every surface that offers to start one', () => {
    // The same drift the record-parts guard grew: a hand-written list that
    // does not notice a new surface checks nothing about it.
    const using = readdirSync(pagesDir)
      .filter((f) => f.endsWith('.tsx'))
      .filter((f) => USES.test(
        readFileSync(path.join(pagesDir, f), 'utf8'),
      ));
    const missing = using.filter((f) => !(f in SURFACES));
    expect(
      missing,
      `${missing.join(', ')} offers to start a record and is not in this test's list`,
    ).toEqual([]);
  });

  it('has somewhere for the control to live', () => {
    // Without this the checks below pass by matching nothing, which is how a
    // guard reports success for a rule it never looked at.
    const src = readFileSync(CONTROL, 'utf8');
    expect(src).toMatch(/className="editorial-newrecord"/);
    expect(src).toMatch(/export default function NewRecord\b/);
    // A dialog, not a strip: showModal is what puts it in the top layer, traps
    // focus and closes on Escape. The `open` attribute renders the same box
    // and does none of that.
    expect(src).toMatch(/showModal\(\)/);
    // A name and nothing else is the whole point: a form that demands a
    // category before it will take a name stops you mid-thought.
    expect(src).toMatch(/onCreate: \(name: string, extra: string, parentId: string\) => Promise<string>/);

    const work = readFileSync(WORK_CONTROL, 'utf8');
    expect(work).toMatch(/className="editorial-newrecord"/);
    expect(work).toMatch(/showModal\(\)/);
    // Its failure is said inside the dialog. Said only in the page's status
    // line it sat behind the dialog, and Create looked like it did nothing.
    expect(work).toMatch(/role="alert"/);
  });

  it('is offered by every surface that holds records, from its masthead', () => {
    for (const [file, method] of Object.entries(SURFACES)) {
      const src = readFileSync(path.join(pagesDir, file), 'utf8');
      // In the head, where it belongs to the surface. In the list column it
      // belonged to the list, and went away with it on a narrow screen.
      expect(src, `${file} does not put the control in its masthead`)
        .toMatch(/action=\{\(\s*\n\s*<New(Record|Work)\b/);
      // A nesting surface offers a second one inside the record, where the
      // parent is the thing you are standing in rather than a choice.
      expect(src, `${file} offers no way to start a record`)
        .toMatch(USES);
      expect(src, `${file} imports the control but renders none`).toMatch(/<New(Record|Work)\b/);
      expect(src, `${file} renders the control but calls nothing`)
        .toMatch(new RegExp(`editorialApi\\.${method}\\b`));
    }
  });

  it('is the only place that writes a create form', () => {
    const offenders = readdirSync(pagesDir)
      .filter((f) => f.endsWith('.tsx'))
      .filter((f) => /className="editorial-newrecord(__|")/.test(
        readFileSync(path.join(pagesDir, f), 'utf8'),
      ));
    expect(
      offenders,
      `${offenders.join(', ')} writes its own create form. Use NewRecord from `
        + 'src/editorial/components/NewRecord.tsx.',
    ).toEqual([]);
  });
});

describe("the universe's new view can start every kind of record", () => {
  // "start with making new things": the new view was the one surface that held records and could start none.
  // It uses the same dialog as every old page, from a row at the foot of each part's list.
  const view = readFileSync(path.join(editorial, 'components', 'ViewNew.tsx'), 'utf8');
  const list = readFileSync(path.join(editorial, 'components', 'UniverseTree.tsx'), 'utf8');
  const page = readFileSync(path.join(pagesDir, 'UniverseView.tsx'), 'utf8');

  it('starts them with the one dialog, not a form of its own', () => {
    expect(view).toMatch(/from '\.\/NewRecord'/);
    expect(view).toMatch(/<NewRecord\b/);
    expect(view).not.toMatch(/<dialog|<form/);
  });

  it('can make each kind the list holds, and says where a new one goes', () => {
    for (const call of ['createCharacter', 'createPlace', 'createCreature', 'createEvent', 'createSociety', 'createFaith', 'createTechnology']) {
      expect(view, `the new view cannot start one with ${call}`).toContain(`editorialApi.${call}(`);
    }
    // A place and an event go inside another; a creature is found somewhere; a technology sits on a shelf.
    expect(view).toMatch(/Inside which place\?/);
    expect(view).toMatch(/Part of which event\?/);
    expect(view).toMatch(/Found at which place\?/);
    expect(view).toMatch(/On which shelf\?/);
  });

  it('offers a row for each of them at the foot of its part of the list', () => {
    for (const kind of ['character', 'place', 'creature', 'event', 'society', 'religion', 'technology']) {
      expect(list, `the list has no "New" row for ${kind}`).toMatch(new RegExp(`${kind}: \\{ kind: '${kind}', row: 'New `));
    }
    expect(page).toMatch(/<ViewNew\b/);
  });

  it('opens it when the author goes into a place or an event with nothing inside', () => {
    expect(page).toMatch(/startInside\('place'/);
    expect(page).toMatch(/startInside\('event'/);
  });
});


describe("the universe's new view can start a story, and a telling of one", () => {
  // "Works are the derivative consumable media of the universe... several of them could retell the same story":
  // a story and a telling are started from the list and from the Stories page, with the old Works page's own
  // dialog (its form, who it is for), not a second one.
  const list = readFileSync(path.join(editorial, 'components', 'UniverseTree.tsx'), 'utf8');
  const page = readFileSync(path.join(pagesDir, 'UniverseView.tsx'), 'utf8');
  const works = readFileSync(path.join(editorial, 'components', 'WorksPage.tsx'), 'utf8');
  const dialog = readFileSync(path.join(editorial, 'components', 'NewWork.tsx'), 'utf8');
  const view = readFileSync(path.join(editorial, 'components', 'ViewNewWork.tsx'), 'utf8');

  it('starts both with the one dialog works are started with, opened straight at the way in asked for', () => {
    expect(view).toMatch(/from '\.\/NewWork'/);
    expect(view).toMatch(/<NewWork\b[^>]*\bshown=/);
    expect(view).toMatch(/editorialApi\.createWork\(/);
    expect(view).not.toMatch(/<dialog|<form/);
    expect(works).not.toMatch(/<dialog|<form/);
    expect(page).toMatch(/<ViewNewWork\b/);
    // Opened from outside it has no button of its own, and says what it is at its head.
    expect(dialog).toMatch(/\{!driven && \(\s*<button/);
    expect(dialog).toMatch(/driven && words\?\.name/);
  });

  it('offers a new story at the foot of the stories, and a new telling under each story', () => {
    expect(list).toMatch(/onNewWork\(\{ way: 'scratch' \}\)/);
    expect(list).toMatch(/onNewWork\(\{ way: 'adapt', from: \{ id: s\.id/);
    expect(list).toMatch(/New story/);
    expect(list).toMatch(/New telling/);
    // A story with no chapters can still be opened in the list, or a telling of it could not be started there.
    expect(list).toMatch(/s\.chapters\.length \|\| s\.tellings\.length \|\| onNewWork/);
  });

  it('offers both on the page of every work too, and never a telling of a telling', () => {
    expect(works).toMatch(/New story/);
    expect(works).toMatch(/onNew && !w\.retells/);
    expect(page).toMatch(/<WorksPage\b/);
  });

  it('keeps what is typed of a new story as its premise, and hands it to the collaborator', () => {
    expect(view).toMatch(/description: spec\.adaptedFromId \? undefined : spec\.brief/);
    expect(page).toMatch(/I have just started this story/);
  });
});
