// Text that comes from outside the server (posts, model answers, the project's config) is passed
// through here before it is shown to an agent or sent in a prompt.

/**
 * Drop invisible characters and collapse whitespace. Format characters (bidi overrides,
 * zero-width joiners, tags) and variation selectors are invisible and can carry hidden data. They
 * go without leaving a space, so that a word or an emoji sequence they joined is not split in
 * two. U+FE0F stays: emoji need it to render.
 */
export function stripInvisible(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\p{Cf}\u{FE00}-\u{FE0E}\u{E0100}-\u{E01EF}]/gu, '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Make text safe to show: drop invisible characters, collapse whitespace and cap the length. */
export function cleanText(value, max) {
  const text = stripInvisible(value);
  if (text.length <= max) return text;
  let cut = text.slice(0, max - 1);
  // The cut can fall inside an emoji; do not leave the first half of a surrogate pair behind.
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return `${cut}…`;
}
