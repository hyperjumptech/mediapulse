import { tokenize } from "./phrase-link-injector.js";
import { distinctiveAnchorTokens } from "./text-similarity.js";

const MIN_TITLE_OVERLAP = 0.5;

const carriesDigit = (token: string): boolean => /\d/u.test(token);

export const lonePointRestatesTitle = (
  points: readonly string[],
  title: string,
): boolean => {
  if (points.length !== 1) {
    return false;
  }
  const pointTokens = distinctiveAnchorTokens(tokenize(points[0] ?? ""));
  const titleTokens = distinctiveAnchorTokens(tokenize(title));
  if (pointTokens.size === 0 || titleTokens.size === 0) {
    return false;
  }

  let shared = 0;
  for (const token of pointTokens) {
    if (titleTokens.has(token)) {
      shared += 1;
      continue;
    }
    if (carriesDigit(token)) {
      return false;
    }
  }

  return shared / pointTokens.size >= MIN_TITLE_OVERLAP;
};
