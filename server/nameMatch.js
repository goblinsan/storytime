/**
 * How a name is found in what is written: as a whole word ("Bo" in "Bo's
 * lamp", never in "boat"), and with its capital when it is one word, so that
 * a name like Will is not found in "will". So a name of two or three letters
 * can be looked for as safely as a long one. In Postgres, \m and \M are where
 * a word starts and ends; `at` finds the same place in JavaScript.
 */
export function nameMatch(name) {
  const text = String(name ?? '').trim();
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const oneWord = !/\s/.test(text);
  const starts = /^[\p{L}\p{N}_]/u.test(text);
  const ends = /[\p{L}\p{N}_]$/u.test(text);
  const found = new RegExp(`${starts ? '(?<![\\p{L}\\p{N}_])' : ''}${escaped}${ends ? '(?![\\p{L}\\p{N}_])' : ''}`, oneWord ? 'u' : 'iu');
  return {
    op: oneWord ? '~' : '~*',
    pattern: `${starts ? '\\m' : ''}${escaped}${ends ? '\\M' : ''}`,
    at: (body) => found.exec(body)?.index ?? -1,
  };
}
