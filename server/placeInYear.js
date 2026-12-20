/**
 * Where in its year a date's own words place an event, for ordering events
 * that share a year on the timeline (server/routes/universeView.js). A date
 * is free words ("Year of the Iron Dirge 304, fifth day"), and sorted as words
 * "fifth day" comes before "first day"; read for what it says, the fifth day
 * comes after the fourth.
 */
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth',
  'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
const ORDINAL_WORD = new RegExp(`\\b(${ORDINALS.join('|')})\\b`);

/**
 * Where in its year a date's own words place an event: "the third day" is 3, "day 12" and "the 12th hour" are
 * 12; null when the words do not say. The year's own number is not a place in it ("Year of the Iron Dirge 304").
 */
export function placeInYear(date) {
  const said = String(date ?? '').toLowerCase();
  const word = said.match(ORDINAL_WORD);
  if (word) return ORDINALS.indexOf(word[1]) + 1;
  const numbered = said.match(/\b(\d{1,3})(?:st|nd|rd|th)\b/) ?? said.match(/\b(?:day|hour|watch|night|week|month)\s+(\d{1,3})\b/);
  return numbered ? Number(numbered[1]) : null;
}
