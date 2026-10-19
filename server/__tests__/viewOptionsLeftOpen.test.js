/**
 * An answer's options are an offer, not a demand (2026-10-19, Desk 0.2.11):
 * every answer ended in three or four options and the next open question, so
 * the author was walked from decision to decision ("it is stuck with asking
 * me to make some decisions on options, but I don't want to make them"), and
 * the Taruc options followed them to The Lamp-Counter. Now the author can
 * leave options open, the agent is told so and is told not to raise them
 * again, it offers none right after recording a decision, and it hears only
 * the conversation about the thing asked about.
 */
import { describe, expect, it } from 'vitest';
import { buildViewPrompt } from '../universeViewAgent.js';
import { threadForAgent } from '../../src/editorial/viewThread.ts';

const lyra = { kind: 'character', id: 'lyra', name: 'Lyra' };
const answer = (extra = {}) => ({ role: 'agent', about: lyra, written: 'Recorded now: Taruc is her brother.', sources: [], new: '', options: [{ label: 'He gave Ansel’s name', text: '...' }, { label: 'A retainer holds it', text: '...' }], ask: '', ...extra });

describe('options the author leaves open', () => {
  it('tells the agent they were left open and not to raise them again', () => {
    const [told] = threadForAgent([answer({ setAside: true })]);
    expect(told.text).toContain('Options (the author left these open: do not raise them again unless asked): A. He gave Ansel’s name; B. A retainer holds it');
  });

  it('lists options plainly when the author has not left them open', () => {
    const [told] = threadForAgent([answer()]);
    expect(told.text).toContain('Options: A. He gave Ansel’s name');
    expect(told.text).not.toContain('left these open');
  });

  it('asks the agent for options only about the question asked, none after a decision, and never to press', () => {
    const prompt = buildViewPrompt({ universe: { title: 'Void Requiem' }, index: [], item: null, message: 'What is the Lamp-Counter about?' });
    expect(prompt).toContain('Offer options only about what the author is asking now.');
    expect(prompt).toContain('leave\n"options" empty and do not raise the next open question');
    expect(prompt).toContain('Never press the author to choose.');
    expect(prompt).toContain('the conversation you are shown is the one about it');
  });
});

/**
 * The design critique of 2026-10-19 found the agent's answers opening with
 * "Recorded now: Taruc is Lyra's older brother..." while every change still
 * waited to be kept (none ever was), and a raw "[character:ea387063-...]" in
 * what one answer wrote.
 */
describe('what an answer says before anything is kept', () => {
  it('asks the agent never to say a change is recorded before the author keeps it', () => {
    const prompt = buildViewPrompt({ universe: { title: 'Void Requiem' }, index: [], item: null, message: 'Make Taruc her brother' });
    expect(prompt).toContain('nothing is recorded until the author keeps the changes');
    expect(prompt).toContain('never write "Recorded now"');
    expect(prompt).toContain('empty right after a decision, and never one that restates an option or an open question');
  });

  it('takes ids out of the prose and counts the record they name as drawn on', async () => {
    const { readViewAnswer } = await import('../universeViewAgent.js');
    const known = new Map([['character:ea387063-6cb4-4d7c-b4e4-c8df7b98018a', 'Taruc']]);
    const answer = readViewAnswer(JSON.stringify({
      written: 'Only one record names a brother: Taruc [character:ea387063-6cb4-4d7c-b4e4-c8df7b98018a], a mechanic.',
      new: '', sources: [], options: [{ label: 'Brother [character:ea387063-6cb4-4d7c-b4e4-c8df7b98018a]', text: 'He is [character:ea387063-6cb4-4d7c-b4e4-c8df7b98018a] her brother.' }], ask: '',
    }), known);
    expect(answer.written).toBe('Only one record names a brother: Taruc, a mechanic.');
    expect(answer.options[0]).toEqual({ label: 'Brother', text: 'He is her brother.' });
    expect(answer.sources).toEqual([{ kind: 'character', id: 'ea387063-6cb4-4d7c-b4e4-c8df7b98018a', name: 'Taruc' }]);
  });
});

/**
 * The conversation as a way to move (2026-10-19): "can the chat also serve as
 * navigation, like i say something like, where did Mara live?" The answer
 * names the one record it is about, and the place opens beside the answer,
 * with a way to go there.
 */
describe('an answer that opens what it is about beside it', () => {
  const known = new Map([['place', 'Slipway 9']].map(([kind, name]) => [`${kind}:slip-9`, name]));
  it('keeps the record it names when the universe has it', async () => {
    const { readViewAnswer } = await import('../universeViewAgent.js');
    const answer = readViewAnswer(JSON.stringify({ written: 'Mara lived at Slipway 9.', new: '', sources: [], options: [], ask: '', open: { kind: 'place', id: 'slip-9' } }), known);
    expect(answer.open).toEqual({ kind: 'place', id: 'slip-9', name: 'Slipway 9' });
  });
  it('opens nothing for a record it does not have, or when there is none', async () => {
    const { readViewAnswer } = await import('../universeViewAgent.js');
    expect(readViewAnswer(JSON.stringify({ written: 'x', new: '', open: { kind: 'place', id: 'nowhere' } }), known).open).toBeNull();
    expect(readViewAnswer(JSON.stringify({ written: 'x', new: '', open: {} }), known).open).toBeNull();
  });
  it('tells the agent when to open something beside its answer', () => {
    const prompt = buildViewPrompt({ universe: { title: 'Void Requiem' }, index: [], item: null, message: 'where did Mara live?' });
    expect(prompt).toContain('put the one record that answers it in "open": it opens beside');
  });
});
