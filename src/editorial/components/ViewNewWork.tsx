import { editorialApi } from '../api';
import NewWork, { type WorkAsk, type WorkSource } from './NewWork';

export type { WorkAsk };

/**
 * Starting a story, or a telling of one, from the universe's new view. From
 * the operator: works "are the derivative consumable media of the universe -
 * games, campaigns, videos, graphic novels, audio books, novels, shows...
 * several of them could retell the same story and add specific elements".
 *
 * It is the dialog the old Works page starts a work with
 * (components/NewWork.tsx): its form, who it is for, what it is called. Here
 * it is opened from outside, straight at the way in that was asked for: a row
 * at the foot of the stories or under a story, or the page of every work.
 *
 * What is typed works the new view's way. Of a new story it is kept as the
 * story's premise and handed to the collaborator as the first thing said about
 * it. Of a telling it is kept with the telling, which every part of it is held
 * to; the telling starts with a part for each part of what it retells. The old
 * page asks for proposals to put in force, which the new view does not show.
 */

interface Props {
  universeId: string;
  /** What was asked for, or null while nothing is being started. */
  working: WorkAsk | null;
  /** The works a telling can be made of: every story, and every telling of one. */
  sources: WorkSource[];
  onDone: () => void;
  onFailed: (why: string) => void;
  /** Made: where to go, and what was typed of a new story, to hand to the collaborator. */
  onMade: (id: string, brief: string | null) => void;
}

export default function ViewNewWork({ universeId, working, sources, onDone, onFailed, onMade }: Props) {
  const telling = working?.way === 'adapt';
  return (
    <NewWork
      works={sources} selected={working?.way === 'adapt' ? working.from : null} shown={working ? working.way : null} onDone={onDone}
      words={{
        name: telling ? 'New telling' : 'New story',
        source: 'A telling of', asking: 'Anything this telling should do? (optional)',
        adaptNote: 'Kept with the telling, and every part of it is held to that. It starts with a part for each part of what it retells.',
        scratchNote: 'Kept as its premise, and handed to the collaborator, who helps you shape it from there.',
      }}
      onCreate={(spec) => editorialApi.createWork(universeId, { ...spec, description: spec.adaptedFromId ? undefined : spec.brief })}
      onFailed={onFailed}
      onCreated={(id, brief) => onMade(id, brief && !telling ? brief : null)}
    />
  );
}
