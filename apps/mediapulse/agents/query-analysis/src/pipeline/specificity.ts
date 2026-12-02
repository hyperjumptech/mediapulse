/** Terms that tie a query to the issuer's market rather than to the whole web. */
const MARKET_TERMS = [
  "indonesia",
  "indonesian",
  "idx",
  "bei",
  "bursa",
  "saham",
  "emiten",
  "rupiah",
  "ojk",
  "jakarta",
] as const;

const MIN_ANCHOR_TOKEN_CHARS = 4;

const GENERIC_NAME_TOKENS: ReadonlySet<string> = new Set([
  "bank",
  "indonesia",
  "indonesian",
  "industri",
  "international",
  "mitra",
  "nasional",
  "persero",
  "tbk",
  "utama",
]);

const tokensOf = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);

/** Issuer context a query is judged against. */
export type QuerySubject = {
  symbol: string;
  name: string;
  aliases?: readonly string[];
  /** Sector, industry, and business-activity wording for this issuer. */
  sectorTerms?: readonly string[];
  partyNames?: readonly string[];
};

const anchorTokensFor = (subject: QuerySubject): Set<string> => {
  const anchors = new Set<string>();
  for (const source of [
    subject.name,
    ...(subject.aliases ?? []),
    ...(subject.sectorTerms ?? []),
    ...(subject.partyNames ?? []),
  ]) {
    for (const token of tokensOf(source)) {
      if (
        token.length >= MIN_ANCHOR_TOKEN_CHARS &&
        !GENERIC_NAME_TOKENS.has(token)
      ) {
        anchors.add(token);
      }
    }
  }

  return anchors;
};

export const isVagueQuery = (text: string, subject: QuerySubject): boolean => {
  const tokens = tokensOf(text);
  if (tokens.length === 0) {
    return true;
  }

  const symbol = subject.symbol.toLowerCase();
  if (tokens.length === 1 && tokens[0] === symbol) {
    return true;
  }

  const anchors = anchorTokensFor(subject);

  return !tokens.some(
    (token) =>
      token === symbol ||
      anchors.has(token) ||
      MARKET_TERMS.includes(token as (typeof MARKET_TERMS)[number]),
  );
};
