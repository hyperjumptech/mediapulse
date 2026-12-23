import { createOpenAI } from "@ai-sdk/openai";
import { generateObject } from "ai";

import {
  MEDIAPULSE_NEWSLETTER_SECTIONS,
  NEWSLETTER_SECTION_IDS,
  type NewsletterSectionId,
} from "@workspace/agent-data-api-contract";
import { applyContractBrief } from "@workspace/agent-runtime";
import {
  MAX_POINT_LENGTH,
  NEWSLETTER_SECTION_KEYS,
  type NewsletterArticle,
  type NewsletterDocument,
  type NewsletterSection,
  type NewsletterSectionKey,
} from "@workspace/email-templates/newsletter-document";
import { formatNewsletterEmailSubject } from "@workspace/email-templates/newsletter-email-subject";
import { logger } from "@workspace/logger";

import {
  CONTENT_GENERATION_CONSTANTS,
  type ResolvedContentGenerationConfig,
} from "./config-schema.js";
import {
  dedupeSourcesAgainstRecentBullets,
  type RecentBullet,
} from "./lib/cross-run-dedup.js";
import {
  dedupeCrossSectionSourceEvents,
  eventEntryOf,
  findKnownEvent,
  type EventDedupDrop,
  type EventEntry,
} from "./lib/event-dedup.js";
import { pointsSupportTitle } from "./lib/points-support-title.js";
import { statesImplausibleAggregate } from "./lib/implausible-aggregate.js";
import { lonePointLacksFact } from "./lib/lone-point-substance.js";
import { lonePointRestatesTitle } from "./lib/lone-point-restates-title.js";
import { findSummarizedEventMatch } from "./lib/summarized-event-dedup.js";
import {
  SAME_EVENT_SYSTEM_PROMPT,
  buildSameEventPrompt,
  laterTellings,
  sameEventGroupsSchema,
  type SameEventRepeat,
} from "./lib/same-event-dedup.js";
import { titleFiguresMissingFromPoints } from "./lib/title-figure-coverage.js";
import { ungroundedEntities } from "./lib/entities-grounded.js";
import {
  citedFigures,
  ungroundedFigures,
  type UngroundedFigure,
} from "./lib/figures-grounded.js";
import {
  createArticleDispositionLedger,
  type ArticleDispositionLedger,
} from "./lib/article-dispositions.js";
import { claimsAvailableLabourAsStaff } from "./lib/labour-pool-claim.js";
import { dropRepeatedClaims } from "./lib/repeated-claim-dedup.js";
import { dropStaleForSection } from "./lib/section-freshness.js";
import { retryWithBackoff } from "./lib/retry.js";
import { sanitizeArticleTitle } from "./lib/sanitize-article-title.js";
import { looksUntranslated } from "./lib/untranslated-title.js";
import { sanitizeSummaryPoints } from "@mediapulse/newsletter-translation";
import { isMetaPoint } from "./lib/meta-point.js";
import { pointsOmitStatedFigures } from "./lib/material-figure-coverage.js";
import { splicesClauses } from "./lib/clause-splice.js";
import { opensWithBareCount } from "./lib/bare-count-lead.js";
import { truncateSources } from "./lib/truncate-sources.js";
import { isRetryableLlmError } from "./llm-classify-error.js";
import { selectArticles, type SelectedArticle } from "./select-articles.js";
import {
  articleInventorySchema,
  articleSummarySchema,
  type ArticleInventory,
  buildArticlePrompt,
  buildBareCountDirective,
  buildClauseSpliceDirective,
  buildInventoryBlock,
  buildIssuerCoverageDirective,
  EMPTY_SUMMARY_DIRECTIVE,
  EXTRACT_ARTICLE_SYSTEM_PROMPT,
  MATERIAL_FIGURE_DIRECTIVE,
  type IssuerFocus,
  SUMMARIZE_ARTICLE_SYSTEM_PROMPT,
} from "./summarize-article.js";
import { issuerMentions, issuerNamesFrom } from "./lib/issuer-mentions.js";
import {
  buildSubjectFallback,
  buildSubjectPrompt,
  newsletterSubjectSchema,
  resolveSubject,
  WRITE_SUBJECT_SYSTEM_PROMPT,
} from "./write-subject.js";
import type { SourceForGeneration } from "./types.js";

export type { SourceForGeneration };

/** Maximum summarizer requests in flight at once. */
export const SUMMARIZER_CONCURRENCY = 5;

/** Maps a stored document section key to the camelCase id the agent-data-api contract stores. */
export const SECTION_ID_BY_DOCUMENT_KEY: Record<
  NewsletterSectionKey,
  NewsletterSectionId
> = {
  "industry-pulse": "industryPulse",
  "issuer-performance": "issuerPerformance",
  "issuer-news": "issuerNews",
  "competitive-landscape": "competitiveLandscape",
  "deals-and-movements": "dealsAndMovements",
  "regulatory-policy-watch": "regulatoryPolicyWatch",
  "disruptors-or-tech": "disruptorsOrTech",
  "quick-hits": "quickHits",
};

const DOCUMENT_KEY_BY_SECTION_ID = Object.fromEntries(
  Object.entries(SECTION_ID_BY_DOCUMENT_KEY).map(([documentKey, sectionId]) => [
    sectionId,
    documentKey as NewsletterSectionKey,
  ]),
) as Record<NewsletterSectionId, NewsletterSectionKey>;

const SECTION_LABEL_BY_ID = Object.fromEntries(
  MEDIAPULSE_NEWSLETTER_SECTIONS.map((section) => [section.id, section.label]),
) as Record<NewsletterSectionId, string>;

/** Per-section article and removal counts from the final newsletter document. */
export type SectionFillSnapshot = {
  bySection: Record<NewsletterSectionId, { citedBullets: number }>;
  sectionsRemoved: NewsletterSectionId[];
};

/**
 * Counts cited articles shipped per newsletter section from the final document.
 * Sections absent from the document contribute 0.
 *
 * @param document - Final document after all pruning passes.
 * @returns Per-section article counts.
 */
export const computeNewsletterSectionFill = (
  document: NewsletterDocument,
): Record<NewsletterSectionId, { citedBullets: number }> => {
  const countByDocumentKey = new Map<string, number>();
  for (const section of document.sections) {
    countByDocumentKey.set(
      section.key,
      (countByDocumentKey.get(section.key) ?? 0) + section.articles.length,
    );
  }

  return Object.fromEntries(
    NEWSLETTER_SECTION_IDS.map((id) => [
      id,
      {
        citedBullets:
          countByDocumentKey.get(DOCUMENT_KEY_BY_SECTION_ID[id]) ?? 0,
      },
    ]),
  ) as Record<NewsletterSectionId, { citedBullets: number }>;
};

export type NewsletterCitationLink = {
  dataSourceId: string;
  sectionKey: string;
};

export const collectNewsletterCitations = (
  document: NewsletterDocument,
  sources: readonly SourceForGeneration[],
): NewsletterCitationLink[] => {
  const dataSourceIdByUrl = new Map<string, string>();
  for (const source of sources) {
    if (source.dataSourceId !== undefined && source.url.length > 0) {
      dataSourceIdByUrl.set(source.url, source.dataSourceId);
    }
  }

  const seen = new Set<string>();
  const citations: NewsletterCitationLink[] = [];

  for (const section of document.sections) {
    const sectionKey = SECTION_ID_BY_DOCUMENT_KEY[section.key];
    for (const article of section.articles) {
      const dataSourceId = dataSourceIdByUrl.get(article.url);
      if (dataSourceId === undefined) {
        continue;
      }
      const dedupeKey = `${dataSourceId}:${sectionKey}`;
      if (seen.has(dedupeKey)) {
        continue;
      }
      seen.add(dedupeKey);
      citations.push({ dataSourceId, sectionKey });
    }
  }

  return citations;
};

/** One written entry within a section, linked to its source article. */
export type NewsletterSectionItemLink = {
  title: string;
  points: string[];
  url: string | null;
  dataSourceId: string | null;
  position: number;
};

/** One section of the shipped newsletter: heading and its written items. */
export type NewsletterSectionLink = {
  sectionKey: string;
  heading: string;
  summary: string | null;
  position: number;
  items: NewsletterSectionItemLink[];
};

/**
 * Builds the grounded section structure from the final document, in document order.
 *
 * The document carries no display heading, so each row stores the canonical section label from the
 * agent-data-api contract, which is what the reader sees above that section.
 *
 * @param document - Final document.
 * @param sources - Selected sources, used to resolve each article's URL back to its data source id.
 * @returns Sections with their items, ready to persist.
 */
export const collectNewsletterSections = (
  document: NewsletterDocument,
  sources: readonly SourceForGeneration[],
): NewsletterSectionLink[] => {
  const dataSourceIdByUrl = new Map<string, string>();
  for (const source of sources) {
    if (source.url.length > 0 && source.dataSourceId !== undefined) {
      dataSourceIdByUrl.set(source.url, source.dataSourceId);
    }
  }

  return document.sections.map((section, position) => {
    const sectionKey = SECTION_ID_BY_DOCUMENT_KEY[section.key];

    return {
      sectionKey,
      heading: SECTION_LABEL_BY_ID[sectionKey],
      summary: null,
      position,
      items: section.articles.map((article, itemPosition) => ({
        title: article.title,
        points: article.points,
        url: article.url,
        dataSourceId: dataSourceIdByUrl.get(article.url) ?? null,
        position: itemPosition,
      })),
    };
  });
};

/** Structured newsletter content returned after a successful generation pass. */
export interface GeneratedContent {
  /** Compelling email subject line (under ~60 chars). */
  subject: string;
  /** Newsletter body: a JSON `newsletterDocumentSchema` document. */
  content: string;
}

/**
 * Extended return type that additionally surfaces token usage and the exact
 * prompt strings sent to the model, needed for provenance fields (MP-CGA-008).
 */
export interface GeneratedContentWithProvenance extends GeneratedContent {
  /**
   * Prompt tokens summed across every summarizer call plus the subject call.
   * `null` when no AI SDK response included usage data.
   */
  promptTokens: number | null;
  /**
   * Completion tokens summed across every summarizer call plus the subject call.
   * `null` when no AI SDK response included usage data.
   */
  completionTokens: number | null;
  /**
   * Total tokens summed across every summarizer call plus the subject call.
   * `null` when no AI SDK response included usage data.
   */
  totalTokens: number | null;
  /** The exact system prompt sent to every summarizer call. */
  systemPrompt: string;
  /** Manifest of the shipped articles, one `sectionKey | title` line per article in render order. */
  resolvedUserPrompt: string;
  /**
   * Reasoning tokens summed across every call that reported them.
   * Present only when the model reports them (gpt-5/o-series with reasoning effort set).
   */
  structuredReasoningTokens?: number;
  /** Articles dropped because their summarizer call failed every retry. */
  articlesSkippedSummaryFailed?: number;
  articlesSkippedSummaryFailedByReason?: SummaryFailureCounts;
  /** Reserve candidates summarized to refill sections a failure had emptied. */
  summaryBackfill?: SummaryBackfillSummary;
  /** Per-section article counts and removed-section list from the final document. */
  sectionFillSnapshot?: SectionFillSnapshot;
  newsletterCitations?: NewsletterCitationLink[];
  /** The exact grounded section structure (heading + written items) as generated. */
  newsletterSections?: NewsletterSectionLink[];
  /** Cross-day dedup counters, present when a recent-bullet corpus was provided. */
  crossRunDedupSummary?: {
    removedCount: number;
    bySection: Record<string, number>;
    removedByIdentity: number;
  };
  /** Cross-section same-event dedup counters and per-drop provenance, present when it removed rows. */
  crossSectionEventDedupSummary?: {
    removedCount: number;
    drops: EventDedupDrop[];
  };
}

/** Structured output shapes this agent asks the model for. */
export type NewsletterObjectSchema =
  | typeof articleInventorySchema
  | typeof articleSummarySchema
  | typeof newsletterSubjectSchema
  | typeof sameEventGroupsSchema;

/** Minimal arguments for a single `generateObject` call. */
export type GenerateNewsletterObjectArgs = {
  model: ReturnType<ReturnType<typeof createOpenAI>>;
  schema: NewsletterObjectSchema;
  system: string;
  prompt: string;
  /** Should always be 0 — we manage our own retry loop via retryWithBackoff. */
  maxRetries: number;
  /** Per-request timeout in milliseconds (passed to the AI SDK). */
  timeout?: number;
};

/** Token usage extracted from a single `generateObject` response. */
export type GenerateNewsletterObjectUsage = {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
};

/** Result of a single `generateObject` call. */
export type GenerateNewsletterObjectResult = {
  object: unknown;
  /**
   * Token usage from the AI SDK response.
   * Present when the model/provider returns usage data; absent otherwise.
   */
  usage?: GenerateNewsletterObjectUsage;
};

/** Injectable wrapper around `generateObject` to allow test substitution. */
export type GenerateNewsletterObjectFn = (
  args: GenerateNewsletterObjectArgs,
) => Promise<GenerateNewsletterObjectResult>;

const defaultGenerateNewsletterObject: GenerateNewsletterObjectFn = async (
  args,
) => {
  const result = await generateObject({
    ...args,
  });
  // AI SDK v6 uses inputTokens/outputTokens (not promptTokens/completionTokens).
  // We map to the contract names (promptTokens/completionTokens/totalTokens) here
  // so the rest of the codebase speaks the contract vocabulary.
  const usage = result.usage
    ? {
        promptTokens: result.usage.inputTokens,
        completionTokens: result.usage.outputTokens,
        totalTokens:
          result.usage.inputTokens !== undefined &&
          result.usage.outputTokens !== undefined
            ? result.usage.inputTokens + result.usage.outputTokens
            : undefined,
        // reasoningTokens is present on reasoning models (gpt-5/o-series).
        ...(result.usage.reasoningTokens !== undefined
          ? { reasoningTokens: result.usage.reasoningTokens }
          : {}),
      }
    : undefined;

  return { object: result.object, usage };
};

/**
 * Orders sources by their authoritative upstream `section` so downstream passes see articles
 * grouped section-by-section. Ordering within a section is otherwise preserved (stable sort).
 *
 * @param sources - Sources to group.
 * @returns Sources reordered so that articles sharing a section are contiguous.
 */
export const groupSourcesBySection = (
  sources: readonly SourceForGeneration[],
): SourceForGeneration[] => {
  const sectionOrder = new Map<string, number>(
    NEWSLETTER_SECTION_IDS.map((id, index) => [id, index]),
  );
  const rankOf = (source: SourceForGeneration): number => {
    if (source.section === undefined || source.section === null) {
      return NEWSLETTER_SECTION_IDS.length;
    }

    return sectionOrder.get(source.section) ?? NEWSLETTER_SECTION_IDS.length;
  };

  return sources
    .map((source, index) => ({ source, index }))
    .sort((left, right) => {
      const rankDiff = rankOf(left.source) - rankOf(right.source);
      if (rankDiff !== 0) {
        return rankDiff;
      }

      return left.index - right.index;
    })
    .map((entry) => entry.source);
};

/** Thrown when the pipeline cannot assemble a newsletter with at least one article. */
export class EmptyNewsletterError extends Error {
  readonly summaryFailures?: SummaryFailureCounts;
  readonly llmError?: { cause: unknown };

  constructor(
    message: string,
    options: {
      summaryFailures?: SummaryFailureCounts;
      llmError?: { cause: unknown };
    } = {},
  ) {
    super(message);
    this.name = "EmptyNewsletterError";
    this.summaryFailures = options.summaryFailures;
    this.llmError = options.llmError;
  }
}

const trimmedOrUndefined = (value?: string | null): string | undefined => {
  const trimmed = value?.trim() ?? "";

  return trimmed.length > 0 ? trimmed : undefined;
};

const hasRenderableUrl = (source: SourceForGeneration): boolean =>
  /^https?:\/\//i.test(source.url.trim());

/**
 * Runs `worker` over `items` with at most `concurrency` calls in flight, preserving input order.
 *
 * @param items - Work items.
 * @param concurrency - Maximum simultaneous workers.
 * @param worker - Async task run per item.
 * @returns Results in the same order as `items`.
 */
const mapWithConcurrency = async <TItem, TResult>(
  items: readonly TItem[],
  concurrency: number,
  worker: (item: TItem) => Promise<TResult>,
): Promise<TResult[]> => {
  const results = new Array<TResult>(items.length);
  let nextIndex = 0;

  const runWorker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index]!);
    }
  };

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

  return results;
};

/**
 * Attempts allowed per article. The second exists only for a heading whose figure no point carried:
 * that is a dropped instruction rather than an unusable article, and naming the omission recovers
 * most of them. Every other failure gives up on the first attempt.
 */
const SUMMARY_ATTEMPTS = 3;

/**
 * Tells the summarizer which heading it left unevidenced.
 *
 * The heading is quoted rather than the parsed figure, because the figure is held normalized
 * ("4465" for "Rp446.5 trillion") and would read as a different number.
 *
 * @param title - The article's translated heading.
 * @returns A directive appended to the article prompt on the retry.
 */
/**
 * Asks for a fact when the only surviving point stated a purpose instead of an event.
 *
 * Deliberately does not ask for more points: the summarizer is told to write as many as the article
 * earns and never to pad, and asking for a count would undo that.
 */
const LONE_POINT_DIRECTIVE =
  "\n\nYour previous summary of this article produced a single point describing what something supports or aims at, rather than what happened. Report the article's most concrete fact instead: a figure, a date, a named party, or a decision taken.";

/**
 * Asks for a fact the heading did not already state, when the only point echoed the heading.
 *
 * Written to be answerable with nothing: the article may genuinely carry no fact past its heading,
 * and the prompt already requires an empty list in that case.
 */
/**
 * Asks for a rewrite when a point overran the character budget.
 *
 * `sanitizeSummaryPoints` clips an over-long point at a clause boundary rather than dropping it, so
 * the reader receives the sentence with its ending gone, and the ending is usually where the
 * consequence sits. Measured across 60 shipped-article cases, every model tested overran on 10% to
 * 49% of its bullets, so this is the common failure rather than an edge case.
 */
const buildOverlongPointDirective = (points: readonly string[]): string =>
  `\n\nYour previous summary of this article ran past the ${String(MAX_POINT_LENGTH)}-character limit on ${String(points.length)} point${points.length === 1 ? "" : "s"}. Rewrite ${points.length === 1 ? "it" : "them"} as shorter complete sentences carrying the same fact, rather than trimming the ending: ${points.map((point) => `"${point.slice(0, 60)}…"`).join(", ")}.`;

const LONE_POINT_RESTATES_TITLE_DIRECTIVE =
  "\n\nYour previous summary of this article produced a single point that repeats the heading and adds nothing to it. Report a fact the heading does not already state. If the article carries none, return no points at all.";

const buildUntranslatedTitleDirective = (title: string): string =>
  `\n\nYour previous title was left in Indonesian: "${title}". Translate it into plain English. Keep every name and figure as written.`;

const buildTitleFigureDirective = (title: string): string =>
  `\n\nYour previous summary of this article stated no point carrying a figure its heading names: "${title}". Report that figure in one of your points, with the base it moved from when the article gives one.`;

const resolveIssuerFocus = (context: {
  tickerName?: string;
  tickerSymbol?: string;
  issuerAliases?: string[];
}): IssuerFocus | undefined => {
  const names = issuerNamesFrom({
    name: context.tickerName,
    symbol: context.tickerSymbol,
    aliases: context.issuerAliases,
  });
  if (names.length === 0) {
    return undefined;
  }
  const label =
    context.tickerName !== undefined && context.tickerSymbol !== undefined
      ? `${context.tickerName} (${context.tickerSymbol})`
      : (context.tickerName ?? context.tickerSymbol ?? names[0] ?? "");

  return { label, names };
};

export const SUMMARY_FAILURE_REASONS = [
  "points_unusable",
  "points_ungrounded",
  "title_figure_ungrounded",
  "title_figure_uncovered",
  "implausible_aggregate",
  "points_off_heading",
  "title_untranslated",
  "llm_error",
] as const;

export type SummaryFailureReason = (typeof SUMMARY_FAILURE_REASONS)[number];

export type SummaryFailureCounts = Record<SummaryFailureReason, number>;

export const countSummaryFailureReasons = (
  outcomes: readonly { status: string; reason?: SummaryFailureReason }[],
): SummaryFailureCounts => {
  const counts = Object.fromEntries(
    SUMMARY_FAILURE_REASONS.map((reason) => [reason, 0]),
  ) as SummaryFailureCounts;
  for (const outcome of outcomes) {
    if (outcome.status === "failed" && outcome.reason !== undefined) {
      counts[outcome.reason] += 1;
    }
  }

  return counts;
};

type SummaryOutcome =
  | {
      status: "summarized";
      entry: SelectedArticle;
      title: string;
      points: string[];
    }
  | {
      status: "failed";
      entry: SelectedArticle;
      reason: SummaryFailureReason;
      llmError?: { cause: unknown };
    };

export type SummaryBackfillSummary = {
  attempted: number;
  recovered: number;
  skippedDuplicates: number;
  bySection: Record<string, { attempted: number; recovered: number }>;
};

/**
 * Replaces articles that failed to summarize with the next-ranked candidates from their own section.
 *
 * - Important: a single round only. A section that keeps failing must degrade rather than spend
 *   model calls until its reserve is exhausted.
 *
 * @param params - First-pass outcomes, the ranked reserve, and the summarizer to retry with.
 * @returns The first-pass outcomes followed by the backfill outcomes, plus per-section counts.
 */
export const backfillFailedSections = async (params: {
  outcomes: readonly SummaryOutcome[];
  reserve: readonly SelectedArticle[];
  summarize: (entry: SelectedArticle) => Promise<SummaryOutcome>;
  minSharedAnchors?: number;
  minContainment?: number;
}): Promise<
  {
    outcomes: SummaryOutcome[];
    duplicates: SelectedArticle[];
  } & SummaryBackfillSummary
> => {
  const outcomes = [...params.outcomes];
  const deficitBySection = new Map<NewsletterSectionKey, number>();
  for (const outcome of params.outcomes) {
    if (outcome.status === "failed") {
      const sectionKey = outcome.entry.sectionKey;
      deficitBySection.set(
        sectionKey,
        (deficitBySection.get(sectionKey) ?? 0) + 1,
      );
    }
  }

  const shippedEvents: EventEntry[] = [];
  for (const outcome of params.outcomes) {
    if (outcome.status !== "summarized") {
      continue;
    }
    const shippedEntry = eventEntryOf(outcome.entry.source);
    if (shippedEntry !== undefined) {
      shippedEvents.push(shippedEntry);
    }
  }

  const candidates: SelectedArticle[] = [];
  const duplicates: SelectedArticle[] = [];
  for (const entry of params.reserve) {
    const remaining = deficitBySection.get(entry.sectionKey) ?? 0;
    if (remaining <= 0) {
      continue;
    }
    const knownEvent = findKnownEvent(
      entry.source,
      shippedEvents,
      params.minSharedAnchors,
      params.minContainment,
    );
    if (knownEvent !== undefined) {
      duplicates.push(entry);
      logger.info(
        {
          sectionKey: entry.sectionKey,
          matchedSectionKey: knownEvent.entry.sectionKey,
          sharedAnchors: knownEvent.shared,
          title: entry.source.title,
          event: "article_summary_backfill_duplicate_skipped",
        },
        "Backfill candidate skipped: its event already summarized in this issue",
      );
      continue;
    }
    candidates.push(entry);
    deficitBySection.set(entry.sectionKey, remaining - 1);
    const candidateEntry = eventEntryOf(entry.source);
    if (candidateEntry !== undefined) {
      shippedEvents.push(candidateEntry);
    }
  }

  if (candidates.length === 0) {
    return {
      outcomes,
      attempted: 0,
      recovered: 0,
      duplicates,
      skippedDuplicates: duplicates.length,
      bySection: {},
    };
  }

  const results = await mapWithConcurrency(
    candidates,
    SUMMARIZER_CONCURRENCY,
    params.summarize,
  );

  const bySection: Record<string, { attempted: number; recovered: number }> =
    {};
  let recovered = 0;
  for (const result of results) {
    const sectionKey = result.entry.sectionKey;
    const counts = bySection[sectionKey] ?? { attempted: 0, recovered: 0 };
    counts.attempted += 1;
    if (result.status === "summarized") {
      counts.recovered += 1;
      recovered += 1;
    }
    bySection[sectionKey] = counts;
    outcomes.push(result);
  }

  return {
    outcomes,
    attempted: candidates.length,
    recovered,
    duplicates,
    skippedDuplicates: duplicates.length,
    bySection,
  };
};

type TokenTotals = {
  promptTokens: number | null;
  completionTokens: number | null;
  totalTokens: number | null;
  reasoningTokens: number | null;
};

const createTokenTotals = (): TokenTotals => ({
  promptTokens: null,
  completionTokens: null,
  totalTokens: null,
  reasoningTokens: null,
});

/** Folds one call's usage into the running totals, leaving a field `null` while never reported. */
const addUsage = (
  totals: TokenTotals,
  usage?: GenerateNewsletterObjectUsage,
): void => {
  if (usage === undefined) {
    return;
  }
  for (const field of [
    "promptTokens",
    "completionTokens",
    "totalTokens",
    "reasoningTokens",
  ] as const) {
    const value = usage[field];
    if (value !== undefined) {
      totals[field] = (totals[field] ?? 0) + value;
    }
  }
};

/**
 * Generates newsletter content by summarizing one selected article at a time.
 *
 * Pipeline: truncate candidate sources, dedup them against recently published bullets and against
 * each other, select the top articles per section by `sectionScore`, summarize each selected
 * article in its own bounded-concurrency `generateObject` call, write the subject in one further
 * call over the selected titles, then assemble the document in code. Titles, URLs, and bylines come
 * from the source row, never from the model.
 *
 * A single article whose summarizer call fails every retry is skipped and counted. A failed subject
 * call falls back to the lead article's title.
 *
 * @param sources - Fetched data sources to summarise into a newsletter.
 * @param config - Resolved agent config (only the model block is read).
 * @param context - Dynamic values for prompt placeholder substitution and light KG context.
 * @param deps - Injectable dependencies: `generateObjectFn` and `sleepFn` for testing.
 * @returns Generated newsletter content plus provenance metadata.
 * @throws `EmptyNewsletterError` when selection or summarization leaves no article to ship.
 */
export async function generateNewsletterWithLlm(
  sources: SourceForGeneration[],
  config: ResolvedContentGenerationConfig,
  context: {
    tickerId: string;
    date: string;
    tickerName?: string;
    tickerSymbol?: string;
    /** KG-resolved competitor list from the content-generation API. */
    competitors?: Array<{ name: string; relation: string }>;
    /** Issuer aliases from the content-generation API. */
    issuerAliases?: string[];
    /** Opaque product brief from the Agent Contract; appended to the system prompt when present. */
    brief?: string;
    /** Recently published bullets for this ticker, used for cross-day dedup. */
    recentBullets?: RecentBullet[];
    dispositions?: ArticleDispositionLedger;
  },
  deps: {
    generateObjectFn?: GenerateNewsletterObjectFn;
    sleepFn?: (ms: number) => Promise<void>;
  } = {},
): Promise<GeneratedContentWithProvenance> {
  const generateFn = deps.generateObjectFn ?? defaultGenerateNewsletterObject;
  const { requestTimeoutMs, truncation, retry } = CONTENT_GENERATION_CONSTANTS;
  const dispositions = context.dispositions ?? createArticleDispositionLedger();

  const sourcesWithinBudget = truncateSources(
    sources,
    truncation.maxCharsPerSource,
    truncation.maxTotalContextChars,
  );
  dispositions.recordRemoved(sources, sourcesWithinBudget, "context_budget");
  const truncatedSources = sourcesWithinBudget.filter(hasRenderableUrl);
  dispositions.recordRemoved(
    sourcesWithinBudget,
    truncatedSources,
    "selection",
    "unusable_url",
  );

  // Dedup runs before any LLM call so no tokens are spent on an article about to be discarded.
  const recentBullets = context.recentBullets ?? [];
  let candidateSources: SourceForGeneration[] = truncatedSources;

  let crossRunDedupSummary:
    | {
        removedCount: number;
        bySection: Record<string, number>;
        removedByIdentity: number;
      }
    | undefined;
  if (recentBullets.length > 0) {
    const crossRunDeduped = dedupeSourcesAgainstRecentBullets(
      candidateSources,
      recentBullets,
      CONTENT_GENERATION_CONSTANTS.crossRunDedup.similarity,
    );
    dispositions.recordRemoved(
      candidateSources,
      crossRunDeduped.sources,
      "cross_run_dedup",
    );
    candidateSources = crossRunDeduped.sources;
    crossRunDedupSummary = {
      removedCount: crossRunDeduped.removedCount,
      bySection: crossRunDeduped.bySection,
      removedByIdentity: crossRunDeduped.removedByIdentity,
    };

    if (crossRunDeduped.removedCount > 0) {
      logger.info(
        {
          tickerId: context.tickerId,
          removedCount: crossRunDeduped.removedCount,
          removedByIdentity: crossRunDeduped.removedByIdentity,
          bySection: crossRunDeduped.bySection,
          minSimilarity: CONTENT_GENERATION_CONSTANTS.crossRunDedup.similarity,
          event: "cross_run_dedup",
        },
        `Cross-run dedup: removed ${String(crossRunDeduped.removedCount)} source(s) repeating recent newsletters`,
      );
    }
  }

  let dedupedDuplicates: SourceForGeneration[] = [];
  let crossSectionEventDedupSummary:
    | { removedCount: number; drops: EventDedupDrop[] }
    | undefined;
  if (CONTENT_GENERATION_CONSTANTS.eventDedup.enabled) {
    const eventDeduped = dedupeCrossSectionSourceEvents(
      candidateSources,
      CONTENT_GENERATION_CONSTANTS.eventDedup.minSharedAnchors,
      CONTENT_GENERATION_CONSTANTS.eventDedup.minContainment,
    );
    dispositions.recordRemoved(
      candidateSources,
      eventDeduped.sources,
      "event_dedup",
    );
    candidateSources = eventDeduped.sources;
    dedupedDuplicates = eventDeduped.duplicates;
    if (eventDeduped.removedCount > 0) {
      crossSectionEventDedupSummary = {
        removedCount: eventDeduped.removedCount,
        drops: eventDeduped.drops,
      };
      logger.info(
        {
          tickerId: context.tickerId,
          removedCount: eventDeduped.removedCount,
          drops: eventDeduped.drops,
          event: "cross_section_event_dedup",
        },
        `Cross-section event dedup: removed ${String(eventDeduped.removedCount)} same-event source(s)`,
      );
    }
  }

  const sectionFreshness = dropStaleForSection(candidateSources);
  if (sectionFreshness.droppedCount > 0) {
    dispositions.recordRemoved(
      candidateSources,
      sectionFreshness.sources,
      "section_freshness",
    );
    candidateSources = sectionFreshness.sources;
    logger.info(
      {
        tickerId: context.tickerId,
        droppedCount: sectionFreshness.droppedCount,
        drops: sectionFreshness.drops,
        event: "section_freshness_dropped",
      },
      `Section freshness: dropped ${String(sectionFreshness.droppedCount)} source(s) older than their section tolerates`,
    );
  }

  const selection = selectArticles(candidateSources);
  for (const { source, reason } of selection.excluded) {
    dispositions.record(source, "selection", reason);
  }
  for (const { source } of selection.reserve) {
    dispositions.record(source, "selection", "over_section_cap");
  }
  for (const { source } of selection.selected) {
    dispositions.record(source, "selected");
  }
  // A duplicate covers the same event as the copy that displaced it, so it stands in when that copy
  // fails to summarize. Ranked behind the genuine per-section overflow, and only ever reached
  // through backfill, so it can never ship alongside its own representative.
  const reserve = [
    ...selection.reserve,
    ...selectArticles(dedupedDuplicates).selected,
  ];
  logger.info(
    {
      tickerId: context.tickerId,
      selectedCount: selection.selected.length,
      ...selection.report,
      event: "article_selection",
    },
    "Article selection complete",
  );

  if (selection.selected.length === 0) {
    throw new EmptyNewsletterError(
      "Article selection produced no articles for the newsletter",
    );
  }

  const openai = createOpenAI({
    apiKey: config.model.apiKey,
    baseURL: config.model.baseUrl,
  });
  const model = openai(config.model.model);

  const systemPrompt = applyContractBrief(
    SUMMARIZE_ARTICLE_SYSTEM_PROMPT,
    context.brief !== undefined ? { brief: context.brief } : undefined,
  );

  const issuerFocus = resolveIssuerFocus(context);

  const tokenTotals = createTokenTotals();

  const extractInventory = async (
    entry: SelectedArticle,
  ): Promise<ArticleInventory | undefined> => {
    if (entry.source.contentIsDescriptionOnly === true) {
      return undefined;
    }
    try {
      const result = await retryWithBackoff(
        async () =>
          generateFn({
            model,
            schema: articleInventorySchema,
            system: EXTRACT_ARTICLE_SYSTEM_PROMPT,
            prompt: buildArticlePrompt(entry.source, issuerFocus),
            maxRetries: 0,
            timeout: requestTimeoutMs,
          }),
        retry,
        isRetryableLlmError,
        { sleepFn: deps.sleepFn },
      );
      addUsage(tokenTotals, result.usage);
      const parsed = articleInventorySchema.safeParse(result.object);
      if (parsed.success) {
        return parsed.data;
      }
      logger.warn(
        {
          tickerId: context.tickerId,
          sectionKey: entry.sectionKey,
          url: entry.source.url,
          issueCount: parsed.error.issues.length,
          event: "article_inventory_unusable",
        },
        "Article inventory did not match its schema; summarizing without it",
      );

      return undefined;
    } catch (err) {
      logger.warn(
        {
          tickerId: context.tickerId,
          sectionKey: entry.sectionKey,
          url: entry.source.url,
          err,
          event: "article_inventory_failed",
        },
        "Article inventory failed after retries; summarizing without it",
      );

      return undefined;
    }
  };

  const summarizeEntry = async (
    entry: SelectedArticle,
  ): Promise<SummaryOutcome> => {
    const inventory = await extractInventory(entry);
    const inventoryBlock =
      inventory === undefined ? "" : buildInventoryBlock(inventory);
    // A heading's figure missing from every point is the model forgetting an instruction, not a bad
    // article, so the article gets one more attempt with the omission named before it is given up.
    let figureDirective = "";
    let softRetryFallback: { title: string; points: string[] } | undefined;
    // One complaint per article. Without this a guard that the model cannot satisfy would spend
    // every attempt restating itself, and the second defect in the same summary would never be put
    // to it.
    const issuedDirectives = new Set<string>();
    const requestRetry = (
      attempt: number,
      key: string,
      directive: string,
    ): boolean => {
      if (attempt >= SUMMARY_ATTEMPTS - 1 || issuedDirectives.has(key)) {
        return false;
      }
      issuedDirectives.add(key);
      figureDirective = directive;

      return true;
    };
    const failed = (
      reason: SummaryFailureReason,
      llmError?: { cause: unknown },
    ): SummaryOutcome => {
      if (softRetryFallback === undefined) {
        return {
          status: "failed",
          entry,
          reason,
          ...(llmError !== undefined ? { llmError } : {}),
        };
      }
      logger.info(
        {
          tickerId: context.tickerId,
          sectionKey: entry.sectionKey,
          url: entry.source.url,
          reason,
          event: "article_issuer_retry_reverted",
        },
        "Issuer retry produced no usable summary; keeping the first summary",
      );

      return {
        status: "summarized",
        entry,
        title: softRetryFallback.title,
        points: softRetryFallback.points,
      };
    };
    for (let attempt = 0; attempt < SUMMARY_ATTEMPTS; attempt += 1) {
      try {
        const result = await retryWithBackoff(
          async () =>
            generateFn({
              model,
              schema: articleSummarySchema,
              system: systemPrompt,
              prompt: `${buildArticlePrompt(entry.source, issuerFocus)}${inventoryBlock}${figureDirective}`,
              maxRetries: 0,
              timeout: requestTimeoutMs,
            }),
          retry,
          isRetryableLlmError,
          { sleepFn: deps.sleepFn },
        );
        const summary = articleSummarySchema.parse(result.object);
        const articleTitle = sanitizeArticleTitle(summary.title);
        addUsage(tokenTotals, result.usage);

        // Restraint is right for a source carrying only its description, where an empty list is the
        // correct answer to a headline restatement. Against a fetched body it is the model dropping
        // an article the newsletter had already selected, so the omission is named once before the
        // article is given up.
        if (
          summary.points.length === 0 &&
          entry.source.contentIsDescriptionOnly !== true &&
          requestRetry(attempt, "empty_summary", EMPTY_SUMMARY_DIRECTIVE)
        ) {
          logger.info(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              title: articleTitle,
              contentLength: entry.source.content.length,
              event: "article_empty_summary_retry",
            },
            "Retrying summary: the model returned no points for a fetched body",
          );
          continue;
        }

        if (looksUntranslated(articleTitle)) {
          if (
            requestRetry(
              attempt,
              "untranslated_title",
              buildUntranslatedTitleDirective(articleTitle),
            )
          ) {
            logger.info(
              {
                tickerId: context.tickerId,
                sectionKey: entry.sectionKey,
                url: entry.source.url,
                title: articleTitle,
                event: "article_title_untranslated_retry",
              },
              "Retrying summary: the title was left in Indonesian",
            );
            continue;
          }
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              title: articleTitle,
              event: "article_title_untranslated",
            },
            "Dropped article: the title was left in Indonesian",
          );

          return failed("title_untranslated");
        }

        // A stray non-Latin glyph or a point cut off against the length budget ships as visibly
        // broken prose, so the point is withheld rather than rendered. An article left with no
        // usable point counts as a summarization failure and drops out with the rest.
        const sanitized = sanitizeSummaryPoints(summary.points);
        if (sanitized.dropped.length > 0) {
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              dropped: sanitized.dropped,
              keptCount: sanitized.points.length,
              event: "summary_point_rejected",
            },
            `Dropped ${String(sanitized.dropped.length)} unusable summary point(s)`,
          );
        }
        const metaPoints = sanitized.points.filter(isMetaPoint);
        const presentPoints = sanitized.points.filter(
          (point) => !isMetaPoint(point),
        );
        if (metaPoints.length > 0) {
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              dropped: metaPoints,
              keptCount: presentPoints.length,
              event: "summary_point_meta",
            },
            `Dropped ${String(metaPoints.length)} point(s) describing the article rather than the news`,
          );
        }
        if (presentPoints.length === 0) {
          return failed("points_unusable");
        }

        const sourceText = `${entry.source.title}\n${entry.source.content}`;
        const descriptionOnly = entry.source.contentIsDescriptionOnly === true;
        const groundedPoints: string[] = [];
        const ungrounded: {
          point: string;
          figures: UngroundedFigure[];
          entities?: string[];
          availableLabourAsStaff?: true;
        }[] = [];
        for (const point of presentPoints) {
          const figures = descriptionOnly
            ? citedFigures(point)
            : ungroundedFigures(point, sourceText);
          const entities = descriptionOnly
            ? ungroundedEntities(point, entry.source.title)
            : [];
          const availableLabourAsStaff = claimsAvailableLabourAsStaff(
            point,
            sourceText,
          );
          if (
            figures.length === 0 &&
            entities.length === 0 &&
            !availableLabourAsStaff
          ) {
            groundedPoints.push(point);
            continue;
          }
          ungrounded.push({
            point,
            figures,
            ...(entities.length > 0 ? { entities } : {}),
            ...(availableLabourAsStaff ? { availableLabourAsStaff } : {}),
          });
        }

        if (ungrounded.length > 0) {
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              ungrounded,
              keptCount: groundedPoints.length,
              event: "summary_point_figure_ungrounded",
            },
            `Dropped ${String(ungrounded.length)} point(s) whose figure or name the article does not support`,
          );
        }

        if (groundedPoints.length === 0) {
          return failed("points_ungrounded");
        }

        // Checked against the body alone, never `sourceText`: when a publisher's own headline
        // carries a figure its body contradicts, including the title in the corpus would let the
        // bad figure vouch for itself and ship as the item's most prominent claim.
        const titleFigures = ungroundedFigures(
          articleTitle,
          entry.source.content,
        );
        if (titleFigures.length > 0) {
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              title: articleTitle,
              ungrounded: titleFigures,
              event: "article_title_figure_ungrounded",
            },
            "Dropped article: its heading cites a figure absent from the article body",
          );

          return failed("title_figure_ungrounded");
        }

        // Grounding cannot catch a publisher's own unit error: the figure is in the article, so the
        // summary is faithful and the number is still wrong. The whole item rests on that unit, so
        // the article is given up rather than the point, and the reserve supplies a replacement.
        const implausible = groundedPoints.find(statesImplausibleAggregate);
        if (implausible !== undefined) {
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              point: implausible,
              event: "article_implausible_aggregate",
            },
            "Dropped article: it states a national aggregate too small to be real",
          );

          return failed("implausible_aggregate");
        }

        const uncoveredFigures = titleFiguresMissingFromPoints(
          articleTitle,
          groundedPoints,
        );
        if (uncoveredFigures.length > 0) {
          if (
            requestRetry(
              attempt,
              "title_figure",
              buildTitleFigureDirective(articleTitle),
            )
          ) {
            logger.info(
              {
                tickerId: context.tickerId,
                sectionKey: entry.sectionKey,
                url: entry.source.url,
                title: articleTitle,
                uncovered: uncoveredFigures,
                event: "article_title_figure_uncovered_retry",
              },
              "Retrying summary: no point carries a figure the heading states",
            );
            continue;
          }
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              title: articleTitle,
              uncovered: uncoveredFigures,
              event: "article_title_figure_uncovered",
            },
            "Dropped article: no point carries a figure its heading states",
          );

          return failed("title_figure_uncovered");
        }

        // Scoped to description-only sources. With a body in hand a lone echo of the heading is
        // rarer and likelier to be the article's actual substance, and a retry there risks
        // thinning an item that was fine. The 150-character description is where this defect
        // lives: there is often nothing past the headline to find, and the prompt already says to
        // return no points in that case.
        const overlongPoints = groundedPoints.filter(
          (point) => point.length > MAX_POINT_LENGTH,
        );
        if (
          overlongPoints.length > 0 &&
          requestRetry(
            attempt,
            "overlong_point",
            buildOverlongPointDirective(overlongPoints),
          )
        ) {
          logger.info(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              lengths: overlongPoints.map((point) => point.length),
              event: "article_overlong_point_retry",
            },
            "Retrying summary: a point ran past the character budget and would ship clipped",
          );
          continue;
        }

        if (
          descriptionOnly &&
          lonePointRestatesTitle(groundedPoints, articleTitle) &&
          requestRetry(
            attempt,
            "lone_point_restates_title",
            LONE_POINT_RESTATES_TITLE_DIRECTIVE,
          )
        ) {
          logger.info(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              title: articleTitle,
              point: groundedPoints[0],
              descriptionOnly,
              event: "article_lone_point_restates_title_retry",
            },
            "Retrying summary: its only point repeats the heading",
          );
          continue;
        }

        if (
          lonePointLacksFact(groundedPoints) &&
          requestRetry(attempt, "lone_point_lacks_fact", LONE_POINT_DIRECTIVE)
        ) {
          logger.info(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              point: groundedPoints[0],
              event: "article_lone_point_lacks_fact_retry",
            },
            "Retrying summary: its only point states a purpose rather than an event",
          );
          continue;
        }

        if (issuerFocus !== undefined) {
          const inArticle = issuerMentions(
            `${entry.source.title}\n${entry.source.content}`,
            issuerFocus.names,
          );
          const inPoints = issuerMentions(
            groundedPoints.join("\n"),
            issuerFocus.names,
          );
          if (inArticle.length > 0 && inPoints.length === 0) {
            if (
              requestRetry(
                attempt,
                "issuer_coverage",
                buildIssuerCoverageDirective(issuerFocus.label),
              )
            ) {
              softRetryFallback = {
                title: articleTitle,
                points: groundedPoints,
              };
              logger.info(
                {
                  tickerId: context.tickerId,
                  sectionKey: entry.sectionKey,
                  url: entry.source.url,
                  title: articleTitle,
                  matchedNames: inArticle,
                  event: "article_issuer_uncovered_retry",
                },
                "Retrying summary: no point names the issuer the article reports on",
              );
              continue;
            }
            if (softRetryFallback !== undefined) {
              logger.info(
                {
                  tickerId: context.tickerId,
                  sectionKey: entry.sectionKey,
                  url: entry.source.url,
                  title: softRetryFallback.title,
                  matchedNames: inArticle,
                  event: "article_issuer_retry_reverted",
                },
                "Issuer retry named no issuer either; keeping the first summary",
              );

              return {
                status: "summarized",
                entry,
                title: softRetryFallback.title,
                points: softRetryFallback.points,
              };
            }
            logger.warn(
              {
                tickerId: context.tickerId,
                sectionKey: entry.sectionKey,
                url: entry.source.url,
                title: articleTitle,
                matchedNames: inArticle,
                points: groundedPoints,
                event: "summary_omits_issuer",
              },
              "Summary names no point about the issuer its article reports on",
            );
          }
        }

        if (
          pointsOmitStatedFigures(entry.source.content, groundedPoints) &&
          !descriptionOnly
        ) {
          if (
            requestRetry(attempt, "material_figure", MATERIAL_FIGURE_DIRECTIVE)
          ) {
            softRetryFallback ??= {
              title: articleTitle,
              points: groundedPoints,
            };
            logger.info(
              {
                tickerId: context.tickerId,
                sectionKey: entry.sectionKey,
                url: entry.source.url,
                title: articleTitle,
                points: groundedPoints,
                event: "article_material_figure_uncovered_retry",
              },
              "Retrying summary: no point carries a figure the article states",
            );
            continue;
          }
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              title: articleTitle,
              points: groundedPoints,
              event: "summary_omits_stated_figures",
            },
            "Summary carries no figure although the article states several",
          );
        }

        const splicedPoints = groundedPoints.filter(splicesClauses);
        if (splicedPoints.length > 0) {
          if (
            requestRetry(
              attempt,
              "clause_splice",
              buildClauseSpliceDirective(splicedPoints),
            )
          ) {
            softRetryFallback ??= {
              title: articleTitle,
              points: groundedPoints,
            };
            logger.info(
              {
                tickerId: context.tickerId,
                sectionKey: entry.sectionKey,
                url: entry.source.url,
                spliced: splicedPoints,
                event: "article_clause_splice_retry",
              },
              "Retrying summary: a point joins two clauses with a semicolon",
            );
            continue;
          }
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              spliced: splicedPoints,
              event: "summary_point_clause_splice",
            },
            "Summary ships a point joining two clauses with a semicolon",
          );
        }

        const bareCountPoints = groundedPoints.filter(opensWithBareCount);
        if (bareCountPoints.length > 0) {
          if (
            requestRetry(
              attempt,
              "bare_count",
              buildBareCountDirective(bareCountPoints),
            )
          ) {
            softRetryFallback ??= {
              title: articleTitle,
              points: groundedPoints,
            };
            logger.info(
              {
                tickerId: context.tickerId,
                sectionKey: entry.sectionKey,
                url: entry.source.url,
                bareCount: bareCountPoints,
                event: "article_bare_count_retry",
              },
              "Retrying summary: a point opens with a bare count",
            );
            continue;
          }
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              bareCount: bareCountPoints,
              event: "summary_point_bare_count",
            },
            "Summary ships a point opening with a bare count",
          );
        }

        if (!pointsSupportTitle(articleTitle, groundedPoints)) {
          logger.warn(
            {
              tickerId: context.tickerId,
              sectionKey: entry.sectionKey,
              url: entry.source.url,
              title: articleTitle,
              points: groundedPoints,
              event: "summary_points_off_heading",
            },
            "Dropped article: no summary point relates to its own heading",
          );

          return failed("points_off_heading");
        }

        return {
          status: "summarized",
          entry,
          title: articleTitle,
          points: groundedPoints,
        };
      } catch (err) {
        logger.warn(
          {
            tickerId: context.tickerId,
            sectionKey: entry.sectionKey,
            url: entry.source.url,
            err,
            event: "article_summary_failed",
          },
          "Article summarization failed after retries; skipping article",
        );

        return failed("llm_error", { cause: err });
      }
    }

    /* v8 ignore next 2 -- every loop path returns or continues, and the last cannot continue */
    return failed("title_figure_uncovered");
  };

  const firstPassOutcomes = await mapWithConcurrency(
    selection.selected,
    SUMMARIZER_CONCURRENCY,
    summarizeEntry,
  );

  const backfill = await backfillFailedSections({
    outcomes: firstPassOutcomes,
    reserve,
    summarize: summarizeEntry,
    minSharedAnchors: CONTENT_GENERATION_CONSTANTS.eventDedup.minSharedAnchors,
    minContainment: CONTENT_GENERATION_CONSTANTS.eventDedup.minContainment,
  });
  const summaryOutcomes = backfill.outcomes;
  for (const { source } of backfill.duplicates) {
    dispositions.record(source, "selection", "backfill_duplicate_event");
  }
  for (const outcome of summaryOutcomes) {
    if (outcome.status === "failed") {
      dispositions.record(outcome.entry.source, "summary", outcome.reason);
    }
  }
  if (backfill.attempted > 0 || backfill.skippedDuplicates > 0) {
    logger.info(
      {
        tickerId: context.tickerId,
        attempted: backfill.attempted,
        recovered: backfill.recovered,
        skippedDuplicates: backfill.skippedDuplicates,
        bySection: backfill.bySection,
        event: "article_summary_backfill",
      },
      `Backfilled ${String(backfill.recovered)} of ${String(backfill.attempted)} article(s) from the ranked reserve`,
    );
  }

  const articlesSkippedSummaryFailed = summaryOutcomes.filter(
    (outcome) => outcome.status === "failed",
  ).length;
  const articlesSkippedSummaryFailedByReason =
    countSummaryFailureReasons(summaryOutcomes);

  if (articlesSkippedSummaryFailed > 0) {
    logger.warn(
      {
        tickerId: context.tickerId,
        skippedCount: articlesSkippedSummaryFailed,
        byReason: articlesSkippedSummaryFailedByReason,
        selectedCount: summaryOutcomes.length,
        event: "article_summaries_skipped",
      },
      `Skipped ${String(articlesSkippedSummaryFailed)} article(s) whose summarization failed`,
    );
  }

  if (articlesSkippedSummaryFailed === summaryOutcomes.length) {
    throw new EmptyNewsletterError(
      "Every selected article failed to summarize",
      {
        summaryFailures: articlesSkippedSummaryFailedByReason,
        llmError: summaryOutcomes.flatMap((outcome) =>
          outcome.status === "failed" && outcome.llmError !== undefined
            ? [outcome.llmError]
            : [],
        )[0],
      },
    );
  }

  const summarizedOutcomes = summaryOutcomes.flatMap((outcome) =>
    outcome.status === "summarized" ? [outcome] : [],
  );
  let sameEventRepeats = new Map<number, SameEventRepeat>();
  if (summarizedOutcomes.length > 1) {
    try {
      const sameEventResult = await retryWithBackoff(
        async () =>
          generateFn({
            model: openai(config.model.sameEventModel),
            schema: sameEventGroupsSchema,
            system: SAME_EVENT_SYSTEM_PROMPT,
            prompt: buildSameEventPrompt(summarizedOutcomes),
            maxRetries: 0,
            timeout: requestTimeoutMs,
          }),
        retry,
        isRetryableLlmError,
        { sleepFn: deps.sleepFn },
      );
      addUsage(tokenTotals, sameEventResult.usage);
      sameEventRepeats = laterTellings(
        sameEventGroupsSchema.parse(sameEventResult.object).groups,
        summarizedOutcomes.length,
      );
    } catch (err) {
      logger.warn(
        {
          tickerId: context.tickerId,
          err,
          event: "same_event_check_failed",
        },
        "Same-event check failed after retries; shipping without it",
      );
    }
  }

  const articlesBySection = new Map<
    NewsletterSectionKey,
    NewsletterArticle[]
  >();
  const selectedSources: SourceForGeneration[] = [];
  const claimsSeen: string[] = [];
  let repeatedClaimsDropped = 0;
  const keptEvents: { title: string; points: readonly string[] }[] = [];
  let translatedDuplicatesDropped = 0;
  let sameEventDuplicatesDropped = 0;
  for (const [index, outcome] of summarizedOutcomes.entries()) {
    const { source } = outcome.entry;

    const repeat = sameEventRepeats.get(index);
    if (repeat !== undefined) {
      sameEventDuplicatesDropped += 1;
      dispositions.record(source, "same_event");
      logger.info(
        {
          tickerId: context.tickerId,
          sectionKey: outcome.entry.sectionKey,
          url: source.url,
          title: outcome.title,
          matchedTitle: summarizedOutcomes[repeat.keptIndex]?.title,
          sameEvent: repeat.event,
          event: "same_event_duplicate_dropped",
        },
        "Dropped article: it reports an event another item in this issue already covers",
      );
      continue;
    }

    // Source-level dedup compared each publisher's own title, so it cannot see that an Indonesian
    // report and an English one are the same story. Both headings are English by now, so the pair
    // it missed is visible here.
    const duplicateOf = findSummarizedEventMatch(
      { title: outcome.title, points: outcome.points },
      keptEvents,
    );
    if (duplicateOf !== undefined) {
      translatedDuplicatesDropped += 1;
      dispositions.record(source, "translated_event");
      logger.info(
        {
          tickerId: context.tickerId,
          sectionKey: outcome.entry.sectionKey,
          url: source.url,
          title: outcome.title,
          matchedTitle: keptEvents[duplicateOf]?.title,
          event: "translated_event_duplicate_dropped",
        },
        "Dropped article: its summarized heading repeats an event already in this issue",
      );
      continue;
    }

    // Two different articles can carry one figure, which source-level dedup has nothing to match
    // on. Points are visited in reading order so the first telling survives.
    const deduped = dropRepeatedClaims([...claimsSeen, ...outcome.points]);
    const points = deduped.points.slice(claimsSeen.length);
    if (points.length === 0) {
      repeatedClaimsDropped += outcome.points.length;
      dispositions.record(source, "repeated_claims");
      continue;
    }
    repeatedClaimsDropped += outcome.points.length - points.length;
    claimsSeen.push(...points);
    keptEvents.push({ title: outcome.title, points });

    const author = trimmedOrUndefined(source.author);
    const sourceName = trimmedOrUndefined(source.source);
    const article: NewsletterArticle = {
      title: outcome.title,
      url: source.url.trim(),
      points,
      ...(author !== undefined ? { author } : {}),
      ...(sourceName !== undefined ? { source: sourceName } : {}),
    };
    const bucket = articlesBySection.get(outcome.entry.sectionKey) ?? [];
    bucket.push(article);
    articlesBySection.set(outcome.entry.sectionKey, bucket);
    selectedSources.push(source);
    dispositions.record(source, "rendered");
  }

  if (sameEventDuplicatesDropped > 0) {
    logger.info(
      {
        tickerId: context.tickerId,
        sameEventDuplicatesDropped,
        event: "same_event_duplicates_dropped",
      },
      `Dropped ${String(sameEventDuplicatesDropped)} article(s) reporting an event already in this issue`,
    );
  }

  if (translatedDuplicatesDropped > 0) {
    logger.info(
      {
        tickerId: context.tickerId,
        translatedDuplicatesDropped,
        event: "translated_event_duplicates_dropped",
      },
      `Dropped ${String(translatedDuplicatesDropped)} article(s) repeating an event under a translated heading`,
    );
  }

  if (repeatedClaimsDropped > 0) {
    logger.info(
      {
        tickerId: context.tickerId,
        repeatedClaimsDropped,
        event: "repeated_claims_dropped",
      },
      `Dropped ${String(repeatedClaimsDropped)} point(s) restating a figure already shipped in this issue`,
    );
  }

  const sections: NewsletterSection[] = NEWSLETTER_SECTION_KEYS.flatMap(
    (key) => {
      const articles = articlesBySection.get(key);

      return articles === undefined || articles.length === 0
        ? []
        : [{ key, articles }];
    },
  );

  if (sections.length === 0) {
    throw new EmptyNewsletterError(
      "No section survived summarization; refusing to persist an empty newsletter",
      { summaryFailures: articlesSkippedSummaryFailedByReason },
    );
  }

  const sectionsAttempted = new Set(
    selection.selected.map((entry) => entry.sectionKey),
  );
  const sectionsShipped = new Set(sections.map((section) => section.key));
  const sectionsRemoved = [...sectionsAttempted]
    .filter((key) => !sectionsShipped.has(key))
    .map((key) => SECTION_ID_BY_DOCUMENT_KEY[key]);

  const document: NewsletterDocument = { version: 1, sections };

  const shippedHeadlines = document.sections.flatMap((section) =>
    section.articles.map((article) => ({
      title: article.title,
      section: SECTION_ID_BY_DOCUMENT_KEY[section.key] ?? section.key,
    })),
  );
  const shippedTitles = shippedHeadlines.map((headline) => headline.title);
  let subjectTitle = buildSubjectFallback(shippedTitles);
  try {
    const subjectResult = await retryWithBackoff(
      async () =>
        generateFn({
          model,
          schema: newsletterSubjectSchema,
          system: WRITE_SUBJECT_SYSTEM_PROMPT,
          prompt: buildSubjectPrompt(shippedHeadlines, {
            symbol: context.tickerSymbol,
            name: context.tickerName,
          }),
          maxRetries: 0,
          timeout: requestTimeoutMs,
        }),
      retry,
      isRetryableLlmError,
      { sleepFn: deps.sleepFn },
    );
    const candidate = newsletterSubjectSchema.parse(
      subjectResult.object,
    ).subject;
    const resolved = resolveSubject(candidate, shippedTitles, {
      symbol: context.tickerSymbol,
      name: context.tickerName,
    });
    if (resolved.rejection !== null) {
      logger.warn(
        {
          tickerId: context.tickerId,
          candidate,
          rejection: resolved.rejection,
          event: "subject_rejected",
        },
        "Generated subject was unusable; fell back to a shipped headline",
      );
    } else if (resolved.subject !== candidate) {
      logger.info(
        {
          tickerId: context.tickerId,
          candidate,
          subject: resolved.subject,
          event: "subject_trimmed",
        },
        "Generated subject was trimmed to the length budget",
      );
    }
    subjectTitle = resolved.subject;
    addUsage(tokenTotals, subjectResult.usage);
  } catch (err) {
    logger.warn(
      {
        tickerId: context.tickerId,
        err,
        event: "subject_generation_failed",
      },
      "Subject generation failed after retries; falling back to the lead article title",
    );
  }

  const subject = formatNewsletterEmailSubject(
    context.tickerSymbol ?? "",
    subjectTitle,
  );

  const resolvedUserPrompt = document.sections
    .flatMap((section) =>
      section.articles.map((article) => `${section.key} | ${article.title}`),
    )
    .join("\n");

  return {
    subject,
    content: JSON.stringify(document),
    promptTokens: tokenTotals.promptTokens,
    completionTokens: tokenTotals.completionTokens,
    totalTokens: tokenTotals.totalTokens,
    systemPrompt,
    resolvedUserPrompt,
    ...(tokenTotals.reasoningTokens !== null
      ? { structuredReasoningTokens: tokenTotals.reasoningTokens }
      : {}),
    articlesSkippedSummaryFailed,
    articlesSkippedSummaryFailedByReason,
    ...(backfill.attempted > 0 || backfill.skippedDuplicates > 0
      ? {
          summaryBackfill: {
            attempted: backfill.attempted,
            recovered: backfill.recovered,
            skippedDuplicates: backfill.skippedDuplicates,
            bySection: backfill.bySection,
          },
        }
      : {}),
    sectionFillSnapshot: {
      bySection: computeNewsletterSectionFill(document),
      sectionsRemoved,
    },
    newsletterCitations: collectNewsletterCitations(document, selectedSources),
    newsletterSections: collectNewsletterSections(document, selectedSources),
    ...(crossRunDedupSummary ? { crossRunDedupSummary } : {}),
    ...(crossSectionEventDedupSummary ? { crossSectionEventDedupSummary } : {}),
  };
}
