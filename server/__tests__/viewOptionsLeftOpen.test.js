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
