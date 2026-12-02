import { tokenize } from "./phrase-link-injector.js";
import { distinctiveAnchorTokens } from "./text-similarity.js";

const GENERIC_MARKET_TERMS: ReadonlySet<string> = new Set([
  "analyst",
  "analysts",
  "bursa",
  "company",
  "companies",
  "emiten",
  "index",
  "indeks",
  "investor",
  "investors",
  "issuer",
  "market",
  "markets",
  "pasar",
  "price",
  "prices",
  "saham",
  "share",
  "shares",
  "stock",
  "stocks",
  "trading",
]);

const SHORT_UPPERCASE_NAME = /\b[\p{Lu}]{2,5}\b/gu;

/**
 * Anchors that identify which story a text is about, with market filler removed.
 *
 * @param text - Heading or summary point.
 * @returns Anchor tokens naming the subject.
 */
const subjectAnchors = (text: string): Set<string> => {
  const anchors = new Set<string>();
  const add = (token: string): void => {
    if (!GENERIC_MARKET_TERMS.has(token)) {
      anchors.add(token);
    }
  };
  for (const anchor of distinctiveAnchorTokens(tokenize(text))) {
    add(anchor);
  }
  for (const match of text.matchAll(SHORT_UPPERCASE_NAME)) {
    add(match[0].toLocaleLowerCase());
  }

  return anchors;
};

export const pointsSupportTitle = (
  title: string,
  points: readonly string[],
): boolean => {
  const titleAnchors = subjectAnchors(title);
  if (titleAnchors.size === 0 || points.length === 0) {
    return true;
  }

  return points.some((point) => {
    for (const anchor of subjectAnchors(point)) {
      if (titleAnchors.has(anchor)) {
        return true;
      }
    }

    return false;
  });
};
