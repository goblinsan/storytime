import { describe, expect, it } from 'vitest';
import {
  buildWorkPanelsPrompt, buildWorkPartsPrompt, buildWorkPrompt,
  checkWorkPanelsAnswer, checkWorkPartsAnswer, readWorkAnswer,
} from '../workAgent.js';

const base = {
  work: { title: 'The Outcast', description: 'Mara leaves the yard.', content: '', partNumber: 1 },
  chain: [{ title: 'Void Sunder', description: 'A convoy crossing.' }],
  before: null, after: null, children: [], cast: [], refs: [], arcs: [], direction: {},
};
const chapter = Array.from({ length: 240 }, (_, i) => `word${i}`).join(' ');

describe('composing a part', () => {
  it('asks for prose as prose, not inside JSON', () => {
    const { prompt, asked } = buildWorkPrompt({ ...base, fields: ['content'] });
    expect(asked).toEqual(['content']);
    expect(prompt).toMatch(/Answer with the prose itself/);
    expect(prompt).not.toMatch(/Answer with JSON/);
  });

  it('still asks for JSON when the answer is a set of fields', () => {
    const { prompt } = buildWorkPrompt({ ...base, fields: ['description'] });
    expect(prompt).toMatch(/Answer with JSON/);
  });

  // The reply that was thrown away twice: a chapter, with no object in it.
  it('reads a chapter written as prose', () => {
    expect(readWorkAnswer(`# Chapter One\n\n${chapter}`, ['content'])).toEqual({ content: chapter });
  });

  it('reads a chapter that came back as JSON anyway', () => {
    expect(readWorkAnswer(JSON.stringify({ content: chapter }), ['content'])).toEqual({ content: chapter });
  });

  it('does not take an apology for a chapter', () => {
    expect(readWorkAnswer('I need more context before I can write this part.', ['content'])).toBeNull();
  });

  it('does not take prose for fields that were asked for as JSON', () => {
    expect(readWorkAnswer(chapter, ['description'])).toBeNull();
  });
});

describe('deciding what a work is made of', () => {
  it('hands a sent-back proposal to the agent with what was said about it', () => {
    const { prompt } = buildWorkPartsPrompt({
      ...base,
      previous: { parts: [{ title: 'The Yard', description: 'She leaves.' }] },
      note: 'Too few parts; the crossing needs its own chapter.',
    });
    expect(prompt).toMatch(/YOU ALREADY PROPOSED THESE/);
    expect(prompt).toMatch(/1\. The Yard: She leaves\./);
    expect(prompt).toMatch(/WHAT THEY SAID: Too few parts/);
  });

  it('treats a note with nothing before it as the ask', () => {
    const { prompt } = buildWorkPartsPrompt({ ...base, note: 'Five chapters.' });
    expect(prompt).toMatch(/WHAT THEY ASKED FOR: Five chapters\./);
    expect(prompt).not.toMatch(/YOU ALREADY PROPOSED/);
  });
});

describe('a work that tells an arc', () => {
  const arc = {
    title: 'The Ghost Signal', description: 'Malakor shepherds a convoy.', throughline: 'Not a revenge story.',
    outOfScope: ['The frame-up stays hidden.'],
    acts: [
      { id: 'a1', actNumber: 1, title: 'The Pull', summary: 'He answers.', beats: ['The distress call.', 'The ambush.'] },
      { id: 'a2', actNumber: 2, title: 'The Detour', summary: 'He tries to leave.', beats: ['The hand-off fails.'] },
    ],
  };

  it('is handed the arc in full, instead of every arc in the universe', () => {
    const { prompt } = buildWorkPrompt({ ...base, arcs: [{ title: 'Another arc', description: 'Elsewhere.' }], arc, fields: ['description'] });
    expect(prompt).toMatch(/THIS WORK TELLS THE ARC "The Ghost Signal"\. Hold to it:/);
    expect(prompt).toMatch(/KEPT OUT OF IT:\n  - The frame-up stays hidden\./);
    expect(prompt).toMatch(/1\. The Pull: He answers\.\n {7}- The distress call\./);
    expect(prompt).not.toMatch(/Another arc/);
  });

  it('tells a part which act it carries, beats and all', () => {
    const { prompt } = buildWorkPrompt({ ...base, arc, act: arc.acts[1], fields: ['content'] });
    expect(prompt).toMatch(/THIS PART TELLS ACT 2: The Detour\nWHAT THE ACT DOES: He tries to leave\.\nITS BEATS, which this part carries:\n  - The hand-off fails\./);
  });

  it('proposes parts that say which act each tells', () => {
    const { prompt } = buildWorkPartsPrompt({ ...base, arc });
    expect(prompt).toMatch(/say which act each part tells/);
    expect(prompt).toMatch(/"act": 1/);
    expect(checkWorkPartsAnswer({ parts: [{ title: 'Ch 1', description: 'x', act: 2 }, { title: 'Ch 2', act: 'soon' }] }))
      .toEqual({ parts: [{ title: 'Ch 1', description: 'x', act: 2 }, { title: 'Ch 2', description: '' }] });
  });
});

describe('revising a written part', () => {
  const prose = ['The coolant manifolds sputtered.', 'She wiped grease from her visor.', 'Nothing more.'].join('\n\n');
  const written = { ...base, work: { ...base.work, content: prose } };

  it('hands over the whole part, paragraphs intact, and asks for all of it back', () => {
    const { prompt } = buildWorkPrompt({ ...written, fields: ['content'], revise: true, brief: 'Make her colder.' });
    expect(prompt).toContain(`THE PART AS IT STANDS:\n${prose}`);
    expect(prompt).toMatch(/Return the whole part, not the changed passages\./);
    expect(prompt).toMatch(/Answer with the revised part itself/);
  });

  it('does not treat an unasked chapter as a revision', () => {
    expect(buildWorkPrompt({ ...written, fields: ['content'] }).prompt).not.toMatch(/THE PART AS IT STANDS/);
  });
});

describe('writing in the work\'s form, for its audience', () => {
  it('asks a graphic novel for a comic script, pitched at its audience', () => {
    const { prompt } = buildWorkPrompt({ ...base, fields: ['content'], form: 'graphic_novel', audience: 'pg13' });
    expect(prompt).toMatch(/THE FORM: a graphic novel, told in chapters/);
    expect(prompt).toMatch(/numbered PAGES/);
    expect(prompt).toMatch(/THE AUDIENCE: PG-13\. Violence can be intense but is never graphic/);
    expect(prompt).toMatch(/Answer with the script itself/);
  });

  it('keeps a prose form asking for prose', () => {
    const { prompt } = buildWorkPrompt({ ...base, fields: ['content'], form: 'novel' });
    expect(prompt).toMatch(/Answer with the prose itself/);
  });

  it('hands an adapted part the whole of the part it adapts, and what was asked of the adaptation', () => {
    const { prompt } = buildWorkPrompt({
      ...base,
      fields: ['content'],
      form: 'graphic_novel',
      source: { title: 'The Carrion Tether', type: 'story', description: '', content: 'Malakor wakes in the wreck.', parts: [] },
      adaptationNote: 'Keep the gore off the page.',
    });
    expect(prompt).toMatch(/THIS IS AN ADAPTATION of "The Carrion Tether", a story/);
    expect(prompt).toContain('THE PART THIS ADAPTS, in full:\nMalakor wakes in the wreck.');
    expect(prompt).toContain('Keep the gore off the page.');
  });

  it('asks a work, never a part, for an image style', () => {
    expect(buildWorkPrompt({ ...base, chain: [], fields: ['imageStyle'], form: 'graphic_novel' }).asked).toEqual(['imageStyle']);
    expect(buildWorkPrompt({ ...base, fields: ['imageStyle'] }).asked).toEqual([]);
  });
});

describe('breaking a page into panels', () => {
  const page = { id: 'p1', pageNumber: 3, note: 'The turn', panels: [] };

  it('asks for the panels of one page, as drawable things', () => {
    const { prompt } = buildWorkPanelsPrompt({ ...base, form: 'graphic_novel', page, panels: [] });
    expect(prompt).toMatch(/THIS IS PAGE 3: The turn\./);
    expect(prompt).toMatch(/four to seven panels/);
    expect(prompt).toMatch(/no thoughts,\nno back story, nothing a reader cannot see/);
    expect(prompt).toMatch(/Answer with JSON/);
  });

  it('hands back the page as it stands, so a redraft keeps what works', () => {
    const { prompt } = buildWorkPanelsPrompt({
      ...base,
      form: 'graphic_novel',
      page,
      panels: [{
        panelNumber: 1, framing: 'Close', description: 'The face-plate.',
        caption: 'Slipway 9.', dialogue: [{ speaker: 'MALAKOR', line: 'Better a rumour.' }], sfx: ['THKT'],
      }],
    });
    expect(prompt).toMatch(/THE PAGE AS IT STANDS/);
    expect(prompt).toMatch(/1\. \[Close\] The face-plate\./);
    expect(prompt).toMatch(/MALAKOR: Better a rumour\./);
    expect(prompt).toMatch(/SFX: THKT/);
  });

  it('calls them shots for a storyboard', () => {
    const { prompt } = buildWorkPanelsPrompt({ ...base, form: 'storyboard', page, panels: [] });
    expect(prompt).toMatch(/into its shots/);
  });

  it('keeps a proposed panel only when something is drawn in it', () => {
    const answer = checkWorkPanelsAnswer({
      panels: [
        { framing: 'Wide', description: 'The yard.', dialogue: [{ speaker: 'LYRA', line: 'Is that him?' }], sfx: ['KTANG'] },
        { caption: 'Nothing is drawn here.' },
      ],
    });
    expect(answer.panels).toHaveLength(1);
    expect(answer.panels[0]).toMatchObject({ framing: 'Wide', description: 'The yard.', caption: '' });
    expect(answer.panels[0].dialogue).toEqual([{ speaker: 'LYRA', line: 'Is that him?' }]);
    expect(checkWorkPanelsAnswer({ panels: [] })).toBeNull();
  });
});
