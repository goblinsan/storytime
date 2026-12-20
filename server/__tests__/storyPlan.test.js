/**
 * A story's plan in words, for the collaborator (server/storyPlan.js): what it
 * is told of the arc a story follows, and what it is told to do with it.
 */
import { describe, expect, it } from 'vitest';
import { PLAN_GUIDANCE, actName, planLines } from '../storyPlan.js';

const plan = {
  id: 'arc-1', title: 'Arc I: The Ghost Signal', brief: 'A hunter is drawn into shepherding a convoy.', throughline: 'Not a revenge story.',
  keptOut: ['The frame-up stays hidden.', 'No rescue from outside.'],
  acts: [
    { id: 'a1', number: 1, title: 'Reluctant Entanglement', span: 'Ch1-2, written', summary: 'He is pulled in against his will.', beats: ['The distress call is an intrusion.'], chapters: [1, 2] },
    { id: 'a2', number: 2, title: '', span: '', summary: '', beats: [], chapters: [] },
  ],
  loose: [5],
  sharedWith: [{ id: 'g', title: 'The Harrowed Veil: Graphic novel', type: 'graphic_novel' }],
};

describe('a story\'s plan, in words', () => {
  it('names an act by its number and its title, when it has one', () => {
    expect(actName(plan.acts[0])).toBe('Act 1, Reluctant Entanglement');
    expect(actName(plan.acts[1])).toBe('Act 2');
  });

  it('says what the story is underneath, what is kept out and is to be held to, and each act with its beats and chapters', () => {
    const lines = planLines(plan, { chapterCount: 5 }).join('\n');
    expect(lines).toContain('THE STORY\'S PLAN, "Arc I: The Ghost Signal" [arc:arc-1]: the author\'s own plan for it, which the writing is held to.');
    expect(lines).toContain('It is shared with "The Harrowed Veil: Graphic novel": a change to it changes it for them too.');
    expect(lines).toContain('In brief: A hunter is drawn into shepherding a convoy.');
    expect(lines).toMatch(/KEPT OUT OF IT\. Hold to these:[^\n]*\n {2}- The frame-up stays hidden\.\n {2}- No rescue from outside\./);
    // Where the author wrote that it falls is left out once chapters are placed in it: the chapters are the fact.
    expect(lines).toContain('  Act 1, Reluctant Entanglement [act:a1]; chapters placed in it: 1, 2.');
    expect(planLines({ ...plan, acts: [{ ...plan.acts[1], span: 'Ch6-8, planned' }] }, {}).join('\n')).toContain('  Act 2 [act:a2] (where it falls: Ch6-8, planned); no chapter placed in it yet.');
    expect(lines).toContain('    What it does: He is pulled in against his will.');
    expect(lines).toContain('  Act 2 [act:a2]; no chapter placed in it yet.');
    expect(lines).toContain('Chapters placed in no act: 5.');
  });

  it('says last which act the chapter in view serves, and nothing of an act that is not this plan\'s', () => {
    expect(planLines(plan, { actId: 'a1', chapterCount: 5 }).at(-1)).toBe('THE CHAPTER IN VIEW IS IN ACT 1, RELUCTANT ENTANGLEMENT: what it does and its beats, above, are what this chapter serves.');
    expect(planLines(plan, { actId: 'elsewhere', chapterCount: 5 }).join('\n')).not.toMatch(/THE CHAPTER IN VIEW IS IN/);
  });

  it('says a plan has no acts yet, and nothing at all of a story with no plan', () => {
    expect(planLines({ ...plan, acts: [], keptOut: [], sharedWith: [], brief: '', throughline: '' }, {})).toEqual([
      'THE STORY\'S PLAN, "Arc I: The Ghost Signal" [arc:arc-1]: the author\'s own plan for it, which the writing is held to.',
      'It has no acts yet.',
    ]);
    expect(planLines(null)).toEqual([]);
  });

  it('is told to work from it, to change the plan itself when a suggestion would, and what it cannot do', () => {
    const guidance = PLAN_GUIDANCE.join(' ');
    expect(guidance).toContain('Work from it.');
    expect(guidance).toContain('make the change to the plan itself, in "changes"');
    expect(guidance).toContain('takes one item on each line');
    expect(guidance).toContain('When the author asks for a new act, add it with an act change.');
    expect(guidance).toContain('You cannot move a chapter between acts');
  });
});
