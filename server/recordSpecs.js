/**
 * The kinds of record a conversation can be about, with their table, the
 * column that names one, and their fields in the words the author knows
 * (docs/story-shaping-plan.md). Kept apart from recordContext.js, which reads
 * the database, so what only needs the shapes does not need a database.
 */
export const SPECS = {
  character: {
    table: 'characters', name: 'name', word: 'character',
    fields: [['role', 'Role'], ['background', 'History'], ['description', 'Bearing'], ['appearance', 'Appearance'],
      ['motivation', 'What they want'], ['tendencies', 'Under pressure'], ['traits', 'Traits']],
  },
  place: {
    table: 'locations', name: 'name', word: 'place',
    fields: [['region_type', 'Kind'], ['description', 'What it is'], ['history', 'History'],
      ['folklore', 'Folklore'], ['biome', 'Biome'], ['ecology', 'Ecology']],
  },
  event: {
    table: 'timeline_events', name: 'title', word: 'event',
    fields: [['date', 'When'], ['description', 'What happened'], ['account', 'The account'],
      ['consequences', 'What it changed'], ['remembrance', 'How it is remembered']],
  },
  society: {
    table: 'factions', name: 'name', word: 'group',
    fields: [['description', 'What it is'], ['history', 'History'], ['goals', 'Goals'], ['doctrine', 'Doctrine'],
      ['technology', 'Technology'], ['economic_leverage', 'Economy'], ['corporate_structure', 'Structure']],
  },
  creature: {
    table: 'bestiary', name: 'name', word: 'creature',
    fields: [['category', 'Kind'], ['description', 'What it is'], ['ecological_niche', 'Niche'],
      ['in_universe_backstory', 'Where it came from'], ['motivation', 'What it is doing'],
      ['tactics', 'Tactics'], ['notes', 'What survivors say']],
  },
  technology: {
    table: 'technologies', name: 'name', word: 'technology',
    fields: [['classification', 'Kind'], ['description', 'What it is'], ['principles', 'How it works'],
      ['history', 'History'], ['limitations', 'Limits'], ['patents_or_taboos', 'Who may have it']],
  },
  // A faith, kept in the first app's table for them: no protection flag and no time of change, only its
  // name and these two. "should get added back", and as a record of its own.
  religion: {
    table: 'religions', name: 'name', word: 'faith',
    fields: [['beliefs', 'What it teaches'], ['deities', 'Who or what it worships']],
  },
  arc: {
    table: 'story_arcs', name: 'title', word: 'story arc',
    fields: [['description', 'In brief'], ['throughline', 'Throughline'], ['out_of_scope', 'Kept out of it'],
      ['details', 'Beats not yet in an act']],
  },
  work: {
    table: 'derivative_works', name: 'title', word: 'work',
    fields: [['type', 'Format'], ['description', 'In brief']],
  },
};
