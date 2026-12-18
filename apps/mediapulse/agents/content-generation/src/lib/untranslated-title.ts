const INDONESIAN_MARKER_WORDS = new Set([
  "yang",
  "dan",
  "di",
  "untuk",
  "dengan",
  "dari",
  "ke",
  "ini",
  "itu",
  "akan",
  "pada",
  "oleh",
  "bagi",
  "serta",
  "setelah",
  "hingga",
  "sejak",
  "lewat",
  "kini",
  "resmi",
  "perkuat",
  "kawal",
  "bekuk",
  "lebih",
  "pakai",
  "biar",
  "bikin",
  "makin",
  "genjot",
]);

const MIN_INDONESIAN_WORDS = 2;

export const looksUntranslated = (title: string): boolean => {
  const words = new Set(title.toLowerCase().match(/\p{L}+/gu) ?? []);
  let hits = 0;
  for (const word of words) {
    if (INDONESIAN_MARKER_WORDS.has(word)) {
      hits += 1;
    }
  }

  return hits >= MIN_INDONESIAN_WORDS;
};
