const NATIONAL_AGGREGATE =
  /\b(?:bank\s+indonesia\s+(?:recorded|records|noted)|nationwide|national(?:ly)?\s+(?:total|volume|transactions?|turnover)|industry-wide|market\s+transactions?|national\s+banking|indonesia'?s?\s+(?:total|entire)\s+\w+|across\s+the\s+(?:banking|national)\s+\w+)\b/iu;

/** A period long enough that a national total cannot stay small. */
const MULTI_MONTH_PERIOD =
  /\b(?:first\s+(?:seven|six|five|four|three|two)\s+months|(?:half|h1|h2|1h|2h)\s*(?:of\s*)?20\d{2}|full\s+year|year[- ]to[- ]date|ytd|annually|per\s+year|first\s+half|second\s+half|throughout\s+20\d{2})\b/iu;

const USD_MILLIONS = /\b(?:us\$|usd|\$)\s?(\d[\d.,]*)\s*(million|mn|juta)\b/iu;

const IDR_BILLIONS = /\b(?:rp|idr)\s?(\d[\d.,]*)\s*(billion|miliar|milyar)\b/iu;

/**
 * Floors below which a multi-month Indonesian national aggregate is not a real number.
 *
 * Deliberately generous. Indonesia's banking system moves billions of dollars a day, so a
 * seven-month national total under US$1bn is wrong by orders of magnitude rather than by a margin,
 * and nothing legitimate sits near the line.
 */
const MIN_NATIONAL_USD_MILLIONS = 1_000;
const MIN_NATIONAL_IDR_BILLIONS = 10_000;

const toNumber = (raw: string): number =>
  Number(raw.replaceAll(/[.,](?=\d{3}\b)/gu, "").replace(",", "."));

export const statesImplausibleAggregate = (point: string): boolean => {
  if (!NATIONAL_AGGREGATE.test(point) || !MULTI_MONTH_PERIOD.test(point)) {
    return false;
  }

  const usd = USD_MILLIONS.exec(point);
  if (usd?.[1] !== undefined && toNumber(usd[1]) < MIN_NATIONAL_USD_MILLIONS) {
    return true;
  }
  const idr = IDR_BILLIONS.exec(point);

  return idr?.[1] !== undefined && toNumber(idr[1]) < MIN_NATIONAL_IDR_BILLIONS;
};
