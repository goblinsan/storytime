/** What each kind of thing in the universe's new view is called, as a word the author knows. */
export const KIND_WORD: Record<string, string> = {
  character: 'Character', place: 'Place', event: 'Event', society: 'Society', creature: 'Creature',
  technology: 'Technology', picture: 'Picture', map: 'Map', story: 'Story', chapter: 'Chapter', timeline: 'The universe', cast: 'The universe',
  religion: 'Religion', religions: 'Culture', politics: 'Culture', works: 'The universe',
};

/** What a story's drawing and its words call a thread: its name without a title, the first word ("Malakor"). */
export const shortName = (name: string) => name.replace(/^(Lord|Lady|Sir|Captain|Commander)\s+/i, '').split(/\s+/)[0];

/** The shelves a technology can sit on in the list, in the order the list shows them. */
export const SHELVES: Array<{ key: string; label: string; one: string }> = [
  { key: 'vehicle', label: 'Vehicles', one: 'Vehicle' },
  { key: 'medicine', label: 'Medicine', one: 'Medicine' },
  { key: 'weapon', label: 'Weapons', one: 'Weapon' },
];
