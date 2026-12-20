/**
 * The forms a work can take, and who it can be for: what the agent is told
 * when it writes one.
 *
 * A graphic novel is not prose with pictures. Asked for "the prose of this
 * part", the agent writes a chapter of prose whatever the work is, so each form
 * says what a part of it IS -- a comic script of pages and panels, a screenplay
 * sequence, an episode of audio drama. The client's list is
 * src/editorial/workFormats.ts; a test holds the two to the same keys.
 */
const PROSE = 'the prose of this part, complete and continuous, 1200 to 2000 words, '
  + 'in the voice of the parts around it. If the previous part is given, begin '
  + 'where it ends; if the next part is given, end where it begins. No headings, '
  + 'no summary, no notes to the reader';

const FOLLOWS = ' If the previous part is given, pick up where it ends; if the next part '
  + 'is given, end where it begins';

export const WORK_FORMS = {
  story: { label: 'a story', parts: 'chapters', script: false, content: PROSE },
  novel: { label: 'a novel', parts: 'chapters', script: false, content: PROSE },
  /**
   * Prose that stops for pictures.
   *
   * Not a graphic novel with paragraphs and not a novel with a cover: the
   * chapter is read as prose, and every so often a plate takes a whole page
   * and the reading pauses on it. So the prose is written whole -- a plate is
   * not a substitute for a scene -- and `plated` says the pictures are placed
   * into it rather than being the form itself.
   */
  illustrated_novel: {
    label: 'an illustrated novel',
    parts: 'chapters',
    script: false,
    plated: true,
    content: 'the prose of this chapter, complete and continuous, 1200 to 2000 words, in the '
      + 'voice of the parts around it. It is illustrated: full-page plates fall between '
      + 'passages, a page or two at a time, so write the prose whole and leave the moments '
      + 'worth seeing standing clearly enough to be drawn -- do not describe a picture and '
      + 'then draw it too. No headings, no summary, no notes to the reader.' + FOLLOWS,
  },
  childrens_book: {
    label: "a children's picture book",
    parts: 'spreads',
    script: false,
    plated: true,
    content: 'the words of this spread of a picture book: 20 to 60 words, meant to be read '
      + 'aloud, in short sentences a young child can follow. The picture carries what is seen, '
      + 'so the words carry what is felt and what happens next. No headings, no narration of '
      + 'what the picture already shows.' + FOLLOWS,
  },
  graphic_novel: {
    label: 'a graphic novel',
    parts: 'chapters',
    script: true,
    content: 'the script of this chapter of a graphic novel, as a comic script: numbered PAGES, '
      + 'about 12 to 20 of them, each broken into numbered PANELS. For every panel say what is '
      + 'drawn -- where, who, what they are doing, how it is framed -- then any CAPTION, each line '
      + 'of DIALOGUE with its speaker named, and any SFX. The pictures carry what prose would '
      + 'narrate: keep captions short and let the panels do the work.' + FOLLOWS,
  },
  screenplay: {
    label: 'a screenplay',
    parts: 'sequences',
    script: true,
    content: 'this sequence as a screenplay: scene headings (INT. or EXT., the place, the time '
      + 'of day), action in the present tense, each speaker\'s name above their dialogue, '
      + 'parentheticals sparingly; about 12 to 20 pages.' + FOLLOWS,
  },
  play: {
    label: 'a stage play',
    parts: 'scenes',
    script: true,
    content: 'this scene as a stage play: bracketed stage directions for what the audience sees '
      + 'and hears, each speaker\'s name in capitals before their lines, and nothing a stage '
      + 'cannot show; about 1500 to 2500 words.' + FOLLOWS,
  },
  storyboard: {
    label: 'a storyboard',
    parts: 'sequences',
    script: true,
    content: 'this sequence as a storyboard: numbered SHOTS, each with its framing (wide, medium, '
      + 'close), what is seen, any camera movement, and the dialogue or sound over it; 20 to 40 '
      + 'shots.' + FOLLOWS,
  },
  podcast: {
    label: 'a podcast audio drama',
    parts: 'episodes',
    script: true,
    content: 'this episode as an audio drama script: everything is heard and nothing is seen. A '
      + 'NARRATOR only where the voices cannot carry it, each speaker\'s name before their lines, '
      + 'SOUND and MUSIC cues in brackets; about 2000 to 3000 words.' + FOLLOWS,
  },
  /**
   * Prose for the ear. From the operator, of what a universe is told as:
   * "games, campaigns, videos, graphic novels, audio books, novels, shows".
   * An audio book is not a podcast drama: one voice reads it, so it is prose,
   * written so that nothing in it needs to be seen.
   */
  audiobook: {
    label: 'an audio book',
    parts: 'chapters',
    script: false,
    content: 'the prose of this chapter, written to be heard: one narrator will read it aloud. Complete and '
      + 'continuous, 1200 to 2000 words, in the voice of the parts around it. Write what a listener can follow '
      + 'without the page: say who speaks before or just after a line of dialogue, keep names and numbers easy to '
      + 'say, and let rhythm do what layout cannot. No headings, no lists, nothing that has to be seen.' + FOLLOWS,
  },
  /** A series for the screen: each part an episode that stands as a story and moves the season on. */
  show: {
    label: 'a show',
    parts: 'episodes',
    script: true,
    content: 'this episode of a show as a teleplay: a short teaser, then acts, each ending on a turn. Scene '
      + 'headings (INT. or EXT., the place, the time of day), action in the present tense, each speaker\'s name '
      + 'above their dialogue, parentheticals sparingly. An episode tells a story of its own and moves the '
      + 'season\'s on; about 25 to 45 pages.' + FOLLOWS,
  },
  promo_video: {
    label: 'a promotional video',
    parts: 'segments',
    script: true,
    content: 'this segment of a promotional video as a script: numbered SHOTS, each with what is '
      + 'seen and the VOICEOVER or on-screen TEXT over it. It sells the story -- its world, its '
      + 'people, what is at stake -- without giving away how it ends; the whole video runs 60 to '
      + '120 seconds',
  },
  campaign: { label: 'a tabletop campaign', parts: 'sessions', script: false, content: PROSE },
  game_concept: { label: 'a game concept', parts: 'sections', script: false, content: PROSE },
};

/** Who a work is for, and what that allows. '' is no audience given. */
export const AUDIENCES = {
  all_ages: {
    label: 'all ages',
    guide: 'Nothing a family film would not show: peril without gore, no swearing, no sexual '
      + 'content, and death kept off the page.',
  },
  pg: {
    label: 'PG',
    guide: 'Mild peril and violence, without blood or injury in detail; no strong language; no '
      + 'sexual content.',
  },
  pg13: {
    label: 'PG-13',
    guide: 'Violence can be intense but is never graphic or gory; death and danger are real but '
      + 'shown with restraint; strong language is rare and never gratuitous; romance goes no '
      + 'further than implication. Mature themes are fine.',
  },
  r: {
    label: 'R',
    guide: 'Violence can be graphic and language strong, and adult themes are fine. No explicit '
      + 'sexual content.',
  },
};

export const WORK_TYPES = Object.keys(WORK_FORMS);

export const formOf = (type) => WORK_FORMS[type] ?? WORK_FORMS.story;

export const audienceOf = (key) => AUDIENCES[key] ?? null;

/** Prose with illustration plates placed into it, rather than drawn throughout. */
export const isPlated = (type) => Boolean(WORK_FORMS[type]?.plated);
