/** One competitor or regulator carried by a Ticker Profile. */
export type MarketParty = {
  name: string;
  aliases: readonly string[];
};

/**
 * The part of an issuer's profile that names other parties.
 *
 * Structural on purpose: the agent-data-api contract's `AnalysisTickerContext` satisfies it, and
 * stating it here keeps this package free of a dependency on the contract.
 */
export type MarketPartyProfile = {
  competitors: readonly MarketParty[];
  regulators: readonly MarketParty[];
};

const MIN_NAME_CHARS = 3;

/** Shortest distinctive token of a party name worth matching on its own. */
const MIN_TOKEN_CHARS = 4;

const GENERIC_NAME_TOKENS: ReadonlySet<string> = new Set([
  "abadi",
  "agency",
  "authority",
  "bank",
  "central",
  "company",
  "control",
  "corporation",
  "development",
  "digital",
  "directorate",
  "energy",
  "estate",
  "exchange",
  "financial",
  "global",
  "group",
  "holding",
  "holdings",
  "indonesia",
  "indonesian",
  "industrial",
  "industri",
  "industry",
  "international",
  "investment",
  "kawasan",
  "kementerian",
  "ministry",
  "national",
  "nasional",
  "perusahaan",
  "persero",
  "product",
  "republic",
  "sector",
  "service",
  "services",
  "state",
  "tbk",
  "telecom",
  "telekomunikasi",
  "aneka",
  "bersama",
  "bumi",
  "cipta",
  "jaya",
  "karya",
  "kopi",
  "makmur",
  "mitra",
  "prima",
  "puncak",
  "sejahtera",
  "sentosa",
  "sinar",
  "solusi",
  "sumber",
  "tunas",
  "utama",
]);

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

const isSymbolLike = (alias: string): boolean =>
  /^[A-Z0-9]+$/u.test(alias) && alias.length <= 6;

const matches = (text: string, candidate: string): boolean => {
  const trimmed = candidate.trim();
  if (trimmed.length < MIN_NAME_CHARS) {
    return false;
  }
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}])`,
    isSymbolLike(trimmed) ? "u" : "iu",
  );

  return pattern.test(text);
};

const candidatesFor = (
  name: string,
  aliases: readonly string[],
): readonly string[] => {
  const candidates = [...aliases, name];
  const leading = name
    .split(/[^\p{L}\p{N}]+/u)
    .find(
      (token) =>
        token.length >= MIN_TOKEN_CHARS &&
        !GENERIC_NAME_TOKENS.has(token.toLowerCase()),
    );
  if (leading !== undefined) {
    candidates.push(leading);
  }

  return candidates;
};

/** A competitor or regulator the article names. */
export type MarketPartyMatch = {
  kind: "competitor" | "regulator";
  name: string;
  /** The spelling the text used, which is rarely the party's registered name. */
  surfaceForm: string;
};

const firstNamedCandidate = (
  text: string,
  party: MarketParty,
): string | null => {
  for (const candidate of candidatesFor(party.name, party.aliases)) {
    if (matches(text, candidate)) {
      return candidate;
    }
  }

  return null;
};

/**
 * Finds every competitor and regulator from the issuer's stored profile that the article names.
 *
 * - Important: a party is reported once, under the first of its spellings that the text carries, so
 *   an article writing a company's name three ways yields one match and not three.
 *
 * @param text - The article's title and content.
 * @param ticker - Issuer context, or `null` when none was supplied.
 * @returns Every party the article names, competitors before regulators.
 */
export const textNamesMarketParties = (
  text: string,
  ticker: MarketPartyProfile | null,
): MarketPartyMatch[] => {
  if (ticker === null || text.trim().length === 0) {
    return [];
  }

  const found: MarketPartyMatch[] = [];
  const seen = new Set<string>();
  const collect = (
    parties: readonly MarketParty[],
    kind: MarketPartyMatch["kind"],
  ): void => {
    for (const party of parties) {
      if (seen.has(party.name)) {
        continue;
      }
      const surfaceForm = firstNamedCandidate(text, party);
      if (surfaceForm !== null) {
        seen.add(party.name);
        found.push({ kind, name: party.name, surfaceForm });
      }
    }
  };

  collect(ticker.competitors, "competitor");
  collect(ticker.regulators, "regulator");

  return found;
};

export const textNamesMarketParty = (
  text: string,
  ticker: MarketPartyProfile | null,
): MarketPartyMatch | null => textNamesMarketParties(text, ticker)[0] ?? null;

/** Legal and corporate-form suffixes that say nothing about which company a name refers to. */
const LEGAL_FORM_TOKENS: ReadonlySet<string> = new Set([
  "bhd",
  "co",
  "corp",
  "corporation",
  "gmbh",
  "inc",
  "incorporated",
  "limited",
  "llc",
  "ltd",
  "persero",
  "plc",
  "pt",
  "pte",
  "sdn",
  "tbk",
]);

export const normalizeEntityName = (name: string): string =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0 && !LEGAL_FORM_TOKENS.has(token))
    .join(" ");
