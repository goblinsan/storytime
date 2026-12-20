import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import type { Movement, StoryPlan as Plan, StoryTelling, ViewItem, ViewWork } from '../api';
import MovementChart, { type Layers } from '../components/MovementChart';
import StoryPlan from '../components/StoryPlan';
import Telling from '../components/Telling';
import WorksPage from '../components/WorksPage';
import { NOTHING_DRAWN } from '../storyChart';
import { tellingName } from '../workFormats';

/**
 * A story's plan on its record and its drawing, a telling against the story it
 * retells, and the page of every work by form. From the operator: arcs were
 * to be "a bit more integrated", and of works, "several of them could retell
 * the same story and add specific elements".
 */

const nothing = () => {};
const text = (html: string) => html.replace(/<title>[^<]*<\/title>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const inRouter = (node: React.ReactNode) => renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);

const plan: Plan = {
  id: 'arc', title: 'Arc I: The Ghost Signal', brief: 'A hunter is drawn in.', throughline: 'Not a revenge story.', keptOut: ['The frame-up stays hidden.'],
  acts: [
    { id: 'a1', number: 1, title: 'Reluctant Entanglement', span: 'Ch1-2, written', summary: 'He is pulled in.', beats: ['The distress call is an intrusion.'], chapters: [1, 2] },
    { id: 'a2', number: 2, title: '', span: '', summary: '', beats: [], chapters: [] },
  ],
  loose: [3], sharedWith: [{ id: 'g', title: 'The Harrowed Veil: Graphic novel', type: 'graphic_novel' }],
};
const story = (more: Partial<ViewItem> = {}): ViewItem => ({
  kind: 'story', id: 's', name: 'The Harrowed Veil', plan,
  plans: [{ id: 'arc', title: 'Arc I: The Ghost Signal', followedBy: ['The Harrowed Veil', 'The Harrowed Veil: Graphic novel'] }, { id: 'other', title: 'Safe Harbor', followedBy: ['The Harrowed Veil: Illustrated novel'] }],
  chapters: [{ id: 'c1', number: 1, title: 'Chapter 1: The Carrion Tether', proseLength: 10 }, { id: 'c2', number: 2, title: 'Chapter 2: Ambush', proseLength: 10 }, { id: 'c3', number: 3, title: 'Chapter 3: The Ghost Hulk', proseLength: 0 }],
  ...more,
} as ViewItem);

describe("a story's plan on its record", () => {
  const record = (item: ViewItem) => inRouter(<StoryPlan universeId="u" story={item} onChanged={nothing} />);

  it('says what it is in brief, its throughline and what is kept out, then each act with where it falls, its beats and its chapters', () => {
    const said = text(record(story()));
    expect(said).toContain('In brief A hunter is drawn in.');
    expect(said).toContain('Throughline Not a revenge story.');
    expect(said).toContain('Kept out of it The frame-up stays hidden.');
    // Where the author wrote that an act falls is not repeated once chapters are placed in it: the chapters are the fact.
    expect(said).toContain('Act 1: Reluctant Entanglement He is pulled in. The distress call is an intrusion. Chapters: 1. The Carrion Tether , 2. Ambush');
    expect(said).not.toContain('Where it falls');
    // An act with nothing written says so, that the conversation is where it is shaped, and can be taken back.
    expect(said).toContain('Act 2 Nothing is written of it yet. Ask the collaborator to shape it. Remove it No chapter is placed in it yet.');
  });

  it('says where the author wrote an act falls while no chapter is placed in it, and keeps an act with words from being removed', () => {
    const noted = { ...plan, acts: [{ ...plan.acts[1], span: 'Ch6-8, planned' }] };
    const html = record(story({ plan: noted }));
    expect(text(html)).toContain('Act 2 Where it falls: Ch6-8, planned');
    expect(html).not.toContain('aria-label="Remove act 2"');
  });

  it('says who shares the plan, since a change to it is a change for them too', () => {
    expect(text(record(story()))).toContain('Shared with The Harrowed Veil: Graphic novel . A change to it is a change for that too.');
    expect(text(record(story({ plan: { ...plan, sharedWith: [] } })))).not.toContain('Shared with');
  });

  it('offers the plans there are to follow, each with whose it is, and none; a new one is a button, never a slip of the list', () => {
    const html = record(story());
    const options = [...html.matchAll(/<option value="([^"]*)"( selected="")?>([^<]+)<\/option>/g)].slice(0, 3).map((m) => [m[1], m[3], Boolean(m[2])]);
    expect(options).toEqual([
      ['', 'None', false],
      ['arc', 'Arc I: The Ghost Signal (The Harrowed Veil: Graphic novel)', true],
      ['other', 'Safe Harbor (The Harrowed Veil: Illustrated novel)', false],
    ]);
    expect(html).not.toContain('value="new"');
    // It shares its plan, so it may start one of its own; a story on a plan of its own is not offered another.
    expect(html).toContain('>Start a plan of its own</button>');
    expect(record(story({ plan: { ...plan, sharedWith: [] } }))).not.toContain('Start a plan of its own');
  });

  it('gives every chapter a chooser for its act, set to the one it is placed in or to none', () => {
    const html = record(story());
    expect(html.match(/aria-label="The act chapter \d is placed in"/g)).toHaveLength(3);
    expect(html).toMatch(/aria-label="The act chapter 1 is placed in"><option value="">In no act<\/option><option value="a1" selected="">Act 1: Reluctant Entanglement<\/option>/);
    expect(html).toMatch(/aria-label="The act chapter 3 is placed in"><option value="" selected="">In no act<\/option>/);
    expect(html).toContain('>Add an act</button>');
  });

  it('says what a plan is for when the story follows none, and offers no act to add until it has one', () => {
    const html = record(story({ plan: null }));
    expect(text(html)).toContain('It follows no plan yet. A plan says what the story is about underneath what happens');
    expect(html).toContain('>Start a plan of its own</button>');
    expect(html).not.toContain('Add an act');
    expect(html).toMatch(/<option value="" selected="">None<\/option>/);
  });

  it('asks for its words when a plan has none yet', () => {
    const empty = { ...plan, brief: '', throughline: '', keptOut: [], acts: [] };
    expect(text(record(story({ plan: empty })))).toContain('Nothing is written of it yet. Tell the collaborator what the story is about underneath, and what to keep out of it.');
    // One started by mistake, that nothing else follows, is said to go when the plan is set back to None.
    expect(text(record(story({ plan: { ...empty, sharedWith: [] } })))).toContain('Chosen by mistake? Set the plan back to None, and this empty one is removed.');
  });
});

describe("the plan's acts on the drawing", () => {
  const chapters = [1, 2, 3, 4, 5].map((n) => ({ id: `c${n}`, number: n, title: `Chapter ${n}` }));
  const movement: Movement = { ...NOTHING_DRAWN, threads: [{ name: 'Malakor', character: null, chapters: [1, 2, 3, 4, 5] }], tension: [0.1, 0.2, 0.3, 0.4, 0.5] };
  const layers: Layers = { turns: true, story: false, themes: false, arcs: [], structure: true, acts: true };
  const acts = [{ id: 'a1', number: 1, title: 'Reluctant Entanglement', chapters: [1, 2] }, { id: 'a2', number: 2, title: 'The Detour Deepens', chapters: [3, 4] }, { id: 'a3', number: 3, title: '', chapters: [5] }];
  const chart = (l: Layers, a = acts) => renderToStaticMarkup(<MovementChart movement={movement} chapters={chapters} layers={l} acts={a} picked={null} onPick={nothing} />);
  const spans = (html: string) => [...html.matchAll(/<g class="uv-mv__act"><text[^>]*x="([\d.]+)"[^>]*>([^<]*)<\/text><path[^>]*d="M([\d.]+) [\d.]+ V [\d.]+ H ([\d.]+)/g)]
    .map((m) => ({ name: m[2], from: Number(m[3]), to: Number(m[4]) }));

  it('draws each act as a span over the chapters placed in it, named, in order', () => {
    const drawn = spans(chart(layers));
    expect(drawn.map((x) => x.name)).toEqual(['Act 1 · Reluctant Entanglement', 'Act 2 · The Detour Deepens', 'Act 3']);
    // Each begins after the last ends, and one over two chapters is wider than one over a single chapter.
    expect(drawn[1].from).toBeGreaterThan(drawn[0].to);
    expect(drawn[2].from).toBeGreaterThan(drawn[1].to);
    expect(drawn[0].to - drawn[0].from).toBeGreaterThan(drawn[2].to - drawn[2].from);
  });

  it('heads them as the plan\'s own, by its name, so they are not read as the structure\'s parts', () => {
    const html = renderToStaticMarkup(<MovementChart movement={movement} chapters={chapters} layers={layers} acts={acts} planTitle="Arc I: The Ghost Signal" picked={null} onPick={nothing} />);
    expect(text(html)).toContain('PLAN Arc I: The Ghost Signal · 3 acts, each over its chapters');
    expect(text(chart(layers))).toContain('PLAN 3 acts, each over its chapters');
  });

  it('says which chapters an act spans to a pointer resting on it', () => {
    const html = chart(layers);
    expect(html).toContain('<title>Act 1 · Reluctant Entanglement: chapters 1 to 2</title>');
    expect(html).toContain('<title>Act 3: chapter 5</title>');
  });

  it('draws an act whose chapters are not side by side as a span for each run of them', () => {
    const drawn = spans(chart(layers, [{ id: 'a1', number: 1, title: 'Frame', chapters: [1, 5] }]));
    expect(drawn.map((x) => x.name)).toEqual(['Act 1 · Frame', 'Act 1 · Frame']);
  });

  it('draws none of them when their layer is off, or no chapter is placed in any', () => {
    expect(chart({ ...layers, acts: false })).not.toContain('uv-mv__act');
    expect(chart(layers, [{ id: 'a1', number: 1, title: 'Empty', chapters: [] }])).not.toContain('uv-mv__act');
  });
});

describe('a telling, against the story it retells', () => {
  const telling: StoryTelling = {
    of: { id: 's', name: 'The Harrowed Veil' }, form: 'Illustrated novel', audience: 'PG-13', asked: "Retell it as Taruc's story.", partWord: 'chapter', partsWord: 'chapters',
    parts: [
      { id: 'p1', number: 1, title: 'Prologue: The Iron Lich', written: true, retells: null },
      { id: 'p2', number: 2, title: 'The Toll', written: false, retells: { id: 'c4', number: 4, title: 'The Toll at Veil Sentinel' } },
    ],
    leftOut: [{ id: 'c1', number: 1, title: 'Chapter 1: The Carrion Tether' }],
    chapters: [{ id: 'c1', number: 1, title: 'Chapter 1: The Carrion Tether' }, { id: 'c4', number: 4, title: 'The Toll at Veil Sentinel' }],
  };
  const shown = (t: StoryTelling) => text(inRouter(<Telling universeId="u" telling={t} />));

  it('leads with what it is a telling of, in what form and for whom, and what was asked of it', () => {
    const said = shown(telling);
    expect(said).toContain('An illustrated novel of The Harrowed Veil , rated PG-13.');
    expect(said).toContain("What was asked of it Retell it as Taruc's story.");
  });

  it('sets each of its parts against the story, with a chooser for the chapter it retells or none', () => {
    const html = inRouter(<Telling universeId="u" telling={telling} />);
    expect(html.match(/<select/g)).toHaveLength(2);
    expect(html).toMatch(/aria-label="The chapter of The Harrowed Veil that 1\. Prologue: The Iron Lich retells"[^>]*><option value="" selected="">No one chapter<\/option>/);
    expect(html).toMatch(/aria-label="The chapter of The Harrowed Veil that 2\. The Toll retells"[^>]*>.*?<option value="c4" selected="">4\. The Toll at Veil Sentinel<\/option>/);
    const said = text(html);
    expect(said).toContain('not written yet');
    // A part set against no chapter may be what the telling adds, or only not linked yet: it does not claim which.
    expect(said).toContain('1 of its 2 chapters retells no one chapter of The Harrowed Veil: what this telling adds, or not set against the story yet.');
    expect(said).toContain('Of The Harrowed Veil, it has no chapter for: 1. The Carrion Tether .');
  });

  it('speaks in the form\'s own words, and says plainly when nothing was asked or nothing is its own', () => {
    const campaign = { ...telling, form: 'Tabletop campaign', audience: '', asked: '', partWord: 'session', partsWord: 'sessions', parts: [telling.parts[1]], leftOut: [] };
    const said = shown(campaign);
    expect(said).toContain('A tabletop campaign of The Harrowed Veil .');
    expect(said).toContain('Nothing in particular was asked of it when it was made.');
    expect(said).toContain('Its sessions, against the story');
    expect(said).toContain('Every one retells a chapter of The Harrowed Veil.');
    expect(shown({ ...campaign, parts: [] })).toContain('It has no sessions yet.');
  });
});

describe('the page Stories opens on', () => {
  const work = (more: Partial<ViewWork>): ViewWork => ({
    id: 's', title: 'The Harrowed Veil', type: 'story', form: 'Story', audience: '', parts: 5, written: 5, partWord: 'chapter', partsWord: 'chapters', brief: 'A hunter is drawn in.', retells: null, tellings: [], ...more,
  });
  const works: ViewWork[] = [
    work({ tellings: [{ id: 'g', title: 'The Harrowed Veil: Graphic novel', type: 'graphic_novel', form: 'Graphic novel' }] }),
    work({ id: 'g', title: 'The Harrowed Veil: Graphic novel', type: 'graphic_novel', form: 'Graphic novel', audience: 'PG-13', written: 1, brief: '', retells: { id: 's', title: 'The Harrowed Veil' } }),
    work({ id: 'l', title: 'The Lamp-Counter', parts: 0, written: 0, brief: '' }),
    work({ id: 'c', title: 'The Long Crossing', type: 'campaign', form: 'Tabletop campaign', parts: 1, written: 0, partWord: 'session', partsWord: 'sessions', brief: '' }),
  ];
  const page = (w: ViewWork[], onNew?: () => void) => renderToStaticMarkup(<WorksPage works={w} chosen={null} onChoose={nothing} onGoIn={nothing} onNew={onNew} />);

  it('sets every work under its form, in the order forms are always listed', () => {
    expect([...page(works).matchAll(/<h2 class="uv-page__label">([^<]+)<\/h2>/g)].map((m) => m[1])).toEqual(['Stories', 'Graphic novels', 'Campaigns']);
  });

  it('says how far each is written in its form\'s own words, who it is for, and what a telling retells', () => {
    const said = text(page(works));
    expect(said).toMatch(/The Harrowed Veil 5 chapters, all written\. A hunter is drawn in\. Told as graphic novel ?\./);
    expect(said).toContain('The Harrowed Veil: Graphic novel A telling of The Harrowed Veil . 5 chapters, 1 written, rated PG-13.');
    expect(said).toContain('The Lamp-Counter No chapters yet.');
    expect(said).toContain('The Long Crossing 1 session, none written yet.');
  });

  it('offers a new story, and a new telling of each work that is not itself a telling', () => {
    expect(page(works)).not.toContain('New story');
    const html = page(works, nothing);
    expect(html).toContain('>New story</button>');
    // At the head of the page, before the first form's heading, where it is in sight.
    expect(html.indexOf('>New story</button>')).toBeLessThan(html.indexOf('uv-page__label'));
    expect([...html.matchAll(/aria-label="New telling of ([^"]+)"/g)].map((m) => m[1])).toEqual(['The Harrowed Veil', 'The Lamp-Counter', 'The Long Crossing']);
  });

  it('says so when nothing is told in the universe yet', () => {
    expect(text(page([]))).toContain('Nothing is told in this universe yet. A story can begin from one line.');
  });
});

describe('what a telling is called under its story', () => {
  it('is its form, when its title is only the story\'s with the form after it', () => {
    expect(tellingName('The Harrowed Veil', { title: 'The Harrowed Veil: Graphic novel', type: 'graphic_novel' })).toEqual({ name: 'Graphic novel', form: null });
  });

  it('is its own title with its form beside, when it has a title of its own', () => {
    expect(tellingName('The Harrowed Veil', { title: 'Safe Harbor', type: 'illustrated_novel' })).toEqual({ name: 'Safe Harbor', form: 'Illustrated novel' });
    expect(tellingName('The Harrowed Veil', { title: 'The Harrowed Veil: For Taruc', type: 'illustrated_novel' })).toEqual({ name: 'For Taruc', form: 'Illustrated novel' });
  });
});
