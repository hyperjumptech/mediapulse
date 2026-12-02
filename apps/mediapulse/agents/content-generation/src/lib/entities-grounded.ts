const PROPER_NOUN_PHRASE =
  /[\p{Lu}][\p{L}&.'’-]*(?:\s+[\p{Lu}][\p{L}&.'’-]*)*/gu;

const ACRONYM = /^[\p{Lu}]{2,6}$/u;

const SENTENCE_SPLIT = /(?<=[.!?])\s+/;

const normalize = (value: string): string =>
  value
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const initialsOf = (phrase: string): string => {
  const words = phrase.split(/\s+/).filter((word) => word.length > 0);

  return words.length < 2
    ? ""
    : words.map((word) => word[0]?.toLocaleLowerCase() ?? "").join("");
};

/**
 * Names a text asserts, skipping the word that opens each sentence.
 *
 * - Important: the opening word is skipped deliberately. English capitalises it whatever it is, so
 *   reading it as a name would drop correct points that merely begin with an ordinary noun. That
 *   lets a name in first position escape the check, which is the cheaper error: these newsletters
 *   are thin already, and deleting a supported fact costs more than missing an unsupported one.
 *
 * @param text - Text to scan.
 * @returns Names in order of appearance, deduplicated.
 */
export const properNounPhrases = (text: string): string[] => {
  const found = new Set<string>();
  for (const sentence of text.split(SENTENCE_SPLIT)) {
    const trimmed = sentence.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const openingWord = trimmed.split(/\s+/)[0] ?? "";
    for (const match of trimmed.matchAll(PROPER_NOUN_PHRASE)) {
      const phrase = match[0].replace(/[.'’-]+$/u, "").trim();
      if (phrase.length === 0 || match.index === 0) {
        continue;
      }
      if (phrase === openingWord) {
        continue;
      }
      found.add(phrase);
    }
  }

  return [...found];
};

/** Longest run of capitalised words an abbreviation is allowed to stand for. */
const MAX_ACRONYM_WORDS = 4;

/** Shortest word that may carry a match, so "the" and "dan" cannot vouch for anything. */
const MIN_MATCHABLE_WORD = 4;

const sameWord = (word: string, titleWord: string): boolean =>
  word.length >= MIN_MATCHABLE_WORD &&
  titleWord.length >= MIN_MATCHABLE_WORD &&
  (word.startsWith(titleWord) || titleWord.startsWith(word));

const titleExpandsAcronym = (acronym: string, title: string): boolean => {
  const capitalisedWords = title
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}]/gu, ""))
    .filter((word) => word.length > 0 && /^\p{Lu}/u.test(word));

  for (let start = 0; start < capitalisedWords.length; start += 1) {
    for (let size = 2; size <= MAX_ACRONYM_WORDS; size += 1) {
      const window = capitalisedWords.slice(start, start + size);
      if (window.length < size) {
        break;
      }
      if (initialsOf(window.join(" ")) === acronym) {
        return true;
      }
    }
  }

  return false;
};

const titleVouchesFor = (phrase: string, title: string): boolean => {
  const normalizedTitle = normalize(title);
  const normalizedPhrase = normalize(phrase);
  if (normalizedPhrase.length === 0) {
    return true;
  }
  const titleWords = normalizedTitle.split(" ").filter(Boolean);
  if (
    titleWords.includes(normalizedPhrase) ||
    normalizedTitle.includes(normalizedPhrase)
  ) {
    return true;
  }

  const phraseInitials = initialsOf(phrase);
  if (phraseInitials.length >= 2 && titleWords.includes(phraseInitials)) {
    return true;
  }

  if (ACRONYM.test(phrase) && titleExpandsAcronym(normalizedPhrase, title)) {
    return true;
  }

  return normalizedPhrase
    .split(" ")
    .some((word) => titleWords.some((titleWord) => sameWord(word, titleWord)));
};

/**
 * Names a point asserts that its article's title does not vouch for.
 *
 * - Important: for a source carrying only its collection-time description there is no article text
 *   to ground against, and the description is not evidence of what the article reports. Callers use
 *   this only in that case; a source with a fetched body grounds against the body instead.
 *
 * @param point - One summary point.
 * @param title - The article's own title.
 * @returns The unvouched names, empty when the point asserts none.
 */
export const ungroundedEntities = (point: string, title: string): string[] =>
  properNounPhrases(point).filter((phrase) => !titleVouchesFor(phrase, title));
