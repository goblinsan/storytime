/** What each kind of thing in the universe's new view is called, as a word the author knows. */
export const KIND_WORD: Record<string, string> = {
  character: 'Character', place: 'Place', event: 'Event', society: 'Society', creature: 'Creature',
  technology: 'Technology', picture: 'Picture', map: 'Map', story: 'Story', chapter: 'Chapter', timeline: 'The universe', cast: 'The universe',
};

/** What a story's drawing and its words call a thread: its name without a title, the first word ("Malakor"). */
export const shortName = (name: string) => name.replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/)[0];
