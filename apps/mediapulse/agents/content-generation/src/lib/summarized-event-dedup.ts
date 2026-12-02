import { tokenize } from "./phrase-link-injector.js";
import {
  distinctiveAnchorTokens,
  shingleIntersectionCount,
} from "./text-similarity.js";

/** One summarized item, reduced to what duplicate detection compares. */
export type SummarizedEvent = {
  title: string;
  points: readonly string[];
};

/**
 * Minimum shared anchors between two summarized headings before they are one event.
 *
 * Higher than the source-level headline threshold because both headings are now English, written by
 * one model from one instruction set. Two summaries of one story converge hard, so a coincidental
 * three-anchor overlap is likelier here than it is across two publishers' own wording.
 */
export const SUMMARIZED_EVENT_MIN_SHARED_ANCHORS = 4;

/** Minimum anchor containment alongside {@link SUMMARIZED_EVENT_MIN_SHARED_ANCHORS}. */
export const SUMMARIZED_EVENT_MIN_CONTAINMENT = 0.75;

const anchorsOf = (event: SummarizedEvent): Set<string> =>
  distinctiveAnchorTokens(tokenize(event.title));

export const findSummarizedEventMatch = (
  candidate: SummarizedEvent,
  kept: readonly SummarizedEvent[],
): number | undefined => {
  const candidateAnchors = anchorsOf(candidate);
  if (candidateAnchors.size === 0) {
    return undefined;
  }

  for (const [index, entry] of kept.entries()) {
    const entryAnchors = anchorsOf(entry);
    if (entryAnchors.size === 0) {
      continue;
    }
    const shared = shingleIntersectionCount(candidateAnchors, entryAnchors);
    if (shared < SUMMARIZED_EVENT_MIN_SHARED_ANCHORS) {
      continue;
    }
    const containment =
      shared / Math.min(candidateAnchors.size, entryAnchors.size);
    if (containment >= SUMMARIZED_EVENT_MIN_CONTAINMENT) {
      return index;
    }
  }

  return undefined;
};
