import { useRef } from 'react';
import { editorialApi } from '../api';
import type { ViewNames } from '../viewNames';
import { SHELVES } from '../viewWords';
import NewRecord from './NewRecord';

/**
 * Starting a record from the universe's new view: a character, a place, a
 * creature, an event, a society, a faith, a technology. From the operator:
 * "yes to all, start with making new things", and of going into something
 * with nothing in it: "they should get to the location creation dialog with
 * the AI assist".
 *
 * So it is that dialog, the one every old page starts a record with
 * (components/NewRecord.tsx): name it yourself, or describe it and have it
 * written. Here it is opened from outside, by a row at the foot of a part's
 * list or by going into something that holds nothing yet, and it knows where
 * the new thing goes: inside the place or the event the author was in, at the
 * place a creature is found, on the shelf a technology was started from.
 *
 * "Describe it" works the new view's own way. The record is made, the author
 * is taken to it, and what they wrote goes to the collaborator as the first
 * thing said about it; the draft comes back in the conversation as changes to
 * keep, like every other change there. The old pages ask for proposals that
 * arrive in the record's fields to put in force, and the new view's record
 * does not show those.
 */

export type MakingKind = 'character' | 'place' | 'creature' | 'event' | 'society' | 'religion' | 'technology';

export interface Making {
  kind: MakingKind;
  /** Where it goes: the place or the event it is inside, the place a creature is found at, the shelf of a technology. */
  inside?: { id: string; name: string } | null;
  /** Why the dialog has come up, when nobody asked for it by name: going into something with nothing inside it. */
  lead?: string;
}

interface Props {
  universeId: string;
  making: Making | null;
  names: ViewNames;
  /** It closed without anything being made. */
  onDone: () => void;
  /** Made: where to go, and what to ask the collaborator about it when the author described it. */
  onMade: (made: { kind: MakingKind; id: string }, brief: string | null) => void;
  onFailed: (why: string) => void;
}

const WRITE_NOTE = 'It is made, and what you wrote goes to the collaborator, who drafts the record from it. '
  + 'The draft arrives in the conversation, for you to keep or not.';

/** What the dialog asks, by kind, in the words the old pages already use for each. */
const ASKS: Record<MakingKind, { label: string; prompt: string; placeholder: string; briefPrompt: string; briefPlaceholder: string }> = {
  character: { label: 'New character', prompt: 'What are they called?', placeholder: 'Lyra of the Outer Rim', briefPrompt: 'Who should they be?', briefPlaceholder: 'A convoy navigator who has never seen the world she is steering toward' },
  place: { label: 'New place', prompt: 'What is it called?', placeholder: 'The Harrowed Veil System', briefPrompt: 'What should it be?', briefPlaceholder: 'A shipbreaking yard that has swallowed the town that services it' },
  creature: { label: 'New creature', prompt: 'What is it called?', placeholder: 'Voidshroud Phantom', briefPrompt: 'What should it be?', briefPlaceholder: 'A scavenger that nests in coolant lines and is drawn to engine noise' },
  event: { label: 'New event', prompt: 'What happened?', placeholder: 'The breach at the west gate', briefPrompt: 'What should it be?', briefPlaceholder: 'A boarding action that went wrong and is remembered as a victory' },
  society: { label: 'New society', prompt: 'What is it called?', placeholder: 'The Charnel Compact', briefPrompt: 'What should it be?', briefPlaceholder: 'A salvage cartel that buys debt and collects it in people' },
  religion: { label: 'New faith', prompt: 'What is it called?', placeholder: 'The Lamp-Keepers', briefPrompt: 'What should it be?', briefPlaceholder: 'A creed of the convoys that counts every lamp as a soul still owed its passage' },
  technology: { label: 'New technology', prompt: 'What is it called?', placeholder: 'Quantum-Soul Binding', briefPrompt: 'What should it be?', briefPlaceholder: "A way to read a dead pilot's last hour out of a wrecked cockpit" },
};

export default function ViewNew({ universeId, making, names, onDone, onMade, onFailed }: Props) {
  // What the author wrote when they chose to describe it, kept from the moment it is made to the moment they arrive.
  const brief = useRef<string | null>(null);
  if (!making) return null;
  const { kind, inside = null } = making;
  const asks = ASKS[kind];

  // Where the new thing goes, for the kinds that go somewhere.
  // When the dialog came up because the author went into something empty, its opening line has already said
  // which one; "(the one you have open)" beside it would be wrong, since it is the one they could not go into.
  const note = making.lead ? { selectedNote: '' } : {};
  const parent = kind === 'place' ? {
    label: 'Inside which place?', selected: inside, options: names.places, none: 'Nothing: it sits at the top of the universe', ...note,
  } : kind === 'event' ? {
    label: 'Part of which event?', selected: inside, options: names.events, none: 'Not part of anything: its own entry on the timeline', ...note,
  } : kind === 'creature' ? {
    label: 'Found at which place?', selected: inside, options: names.places, none: 'Nowhere recorded yet', selectedNote: '',
  } : kind === 'technology' ? {
    label: 'On which shelf?', selected: inside, options: SHELVES.map((x) => ({ id: x.key, name: x.label })), none: 'Other', selectedNote: '',
  } : undefined;

  const create = async (name: string, extra: string, parentId: string): Promise<string> => {
    if (kind === 'character') return (await editorialApi.createCharacter(universeId, name)).id;
    if (kind === 'society') return (await editorialApi.createSociety(universeId, name)).id;
    if (kind === 'religion') return (await editorialApi.createFaith(universeId, name)).id;
    if (kind === 'place') return String((await editorialApi.createPlace(universeId, { name, parentId: parentId || null })).id);
    if (kind === 'event') {
      const made = await editorialApi.createEvent(universeId, name, extra);
      if (parentId) await editorialApi.updateEvent(made.id, { parentId });
      return made.id;
    }
    if (kind === 'creature') {
      const made = await editorialApi.createCreature(universeId, name);
      if (parentId) await editorialApi.addCreatureRange(made.id, parentId);
      return made.id;
    }
    const made = await editorialApi.createTechnology(universeId, name);
    if (parentId) await editorialApi.setTechnologyShelf(universeId, made.id, parentId);
    return made.id;
  };

  return (
    <NewRecord
      key={`${kind}:${inside?.id ?? ''}:${making.lead ?? ''}`}
      shown onDone={onDone} lead={making.lead} writeNote={WRITE_NOTE}
      label={asks.label} prompt={asks.prompt} placeholder={asks.placeholder}
      briefPrompt={asks.briefPrompt} briefPlaceholder={asks.briefPlaceholder}
      extra={kind === 'event' ? { label: 'When? Optional, and in whatever words the timeline uses.', placeholder: 'Year of the Iron Dirge 304' } : undefined}
      parent={parent}
      onCreate={create}
      onWrite={async (_id, said) => { brief.current = said; }}
      onCreated={(id, written) => { onMade({ kind, id }, written ? brief.current : null); brief.current = null; }}
      onFailed={onFailed}
    />
  );
}
