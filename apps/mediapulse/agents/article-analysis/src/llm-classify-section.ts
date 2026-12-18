import { createHash } from "node:crypto";

import { createOpenAI } from "@ai-sdk/openai";
import { generateObject, type ModelMessage } from "ai";
import {
  applyContractBrief,
  extractLlmUsage,
  type OnLlmUsage,
} from "@workspace/agent-runtime";
import {
  ARTICLE_SUBJECT_KINDS,
  MEDIAPULSE_NEWSLETTER_SECTIONS,
  NEWSLETTER_SECTION_PRECEDENCE,
  type AnalysisTickerContext,
  type ArticleSubjectKind,
  type PostAnalysisScoreBreakdown,
} from "@workspace/agent-data-api-contract";
import { z } from "zod";

import {
  flattenAcceptanceCriteria,
  substituteTickerPlaceholders,
  type AcceptanceCriteriaRule,
} from "./config-schema.js";
import { namesForeignSymbolHomonym } from "./utilities/foreign-symbol-homonym.js";
import {
  nonNewsContentClass,
  type NonNewsClass,
} from "./utilities/non-news-content.js";
import {
  textNamesIssuer,
  titleNamesIssuer,
} from "./utilities/title-names-issuer.js";
import { isUserGeneratedHost } from "@workspace/utils";

const carriesNoNewsReason = (label: string): string =>
  `Rejected — carries no news: the article is a ${label} naming the issuer or its market, with no financial, operational, or regulatory fact.`;

const NON_NEWS_REJECTION_REASONS: Record<NonNewsClass, string> = {
  recruitment: carriesNoNewsReason("recruitment notice"),
  competition_call: carriesNoNewsReason(
    "competition or award call for entries",
  ),
  community_activity: carriesNoNewsReason("community or CSR activity report"),
  stock_market:
    "Rejected — stock-market story: the headline reports share prices, an index, fund flows, or stock picks, which newsletters never carry.",
};

/** Article content past this many characters is truncated before classification. */
export const MAX_CONTENT_CHARS = 12000;

/**
 * Least share of a section's rules an article must match to reach that section on the
 * issuer-named-in-title fallback, when it clears no section's gate.
 */
export const MIN_ISSUER_FALLBACK_FRACTION = 0.5;

/** Reason strings are capped to this length by the analysis contract. */
const MAX_REASON_CHARS = 2000;

/** Longest note kept per rule in the persisted score breakdown. */
const NOTE_DISPLAY_LIMIT = 240;

/**
 * Holds a rule note to {@link NOTE_DISPLAY_LIMIT} for storage.
 *
 * @param note - Note as the model wrote it.
 * @returns The note, truncated when it runs long.
 */
const clampNote = (note: string): string =>
  note.length <= NOTE_DISPLAY_LIMIT
    ? note
    : `${note.slice(0, NOTE_DISPLAY_LIMIT - 1)}…`;

/** Fallback note when the model omits a judgment for a configured rule. */
const MISSING_EVALUATION_NOTE = "No judgment returned; treated as not matched.";

export const ARTICLE_SUBJECT_GATE_TEXT = [
  "Before judging the rules, decide what the article is mainly about. Judge from the headline and most of the text, not from a name that appears once in passing. Pick exactly one kind:",
  "- issuer: the article is mainly about the issuer or a company in its corporate group (parent, subsidiary, or brand), even one listed under its own symbol.",
  "- competitor: the article is mainly about a business move by a company that competes with the issuer in a market the issuer serves in Indonesia, such as a launch, price change, expansion, contract, result, deal, licence, or capacity change. A competitor named in a story about something else does not count. A promotion, discount, prize draw, loyalty reward, or event aimed at consumers is not a business move.",
  "- industry: the article is mainly about a change across the issuer's own industry in Indonesia, such as demand, prices, supply, capacity, or input costs. World prices of a commodity the issuer produces or buys count. The economy at large, consumers in general, or a foreign regulator's warning do not.",
  "- regulation: the article is mainly about a rule, licence, tariff, quota, subsidy, court ruling, or enforcement action that governs how companies in the issuer's industry operate. A regulator acting on a different industry it also supervises does not count, nor do rules for listed companies or the stock market in general, nor advice or warnings to the public.",
  "- unrelated: anything else. This includes a company outside the issuer's market and group; another firm's consumer promotion, discount, or event; share prices, index moves, fund flows, or stock picks; crime, politics, sport, entertainment, science, awards, ceremonies, charity, or a person's wealth; general economic comment not specific to the issuer's industry; and another country's market with no stated tie to Indonesia.",
  "In the note, name the article's main subject in a few words.",
].join("\n");

const RELEVANT_SUBJECT_KINDS: ReadonlySet<ArticleSubjectKind> = new Set([
  "issuer",
  "competitor",
  "industry",
  "regulation",
]);

const ISSUER_SECTIONS = ["issuerPerformance", "issuerNews"] as const;

const SECTIONS_CLOSED_TO_SUBJECT: Record<
  ArticleSubjectKind,
  readonly string[]
> = {
  issuer: ["competitiveLandscape"],
  competitor: ISSUER_SECTIONS,
  industry: ISSUER_SECTIONS,
  regulation: ISSUER_SECTIONS,
  unrelated: [],
};

const SUBJECT_HOME_SECTION: Record<ArticleSubjectKind, string | null> = {
  issuer: "issuerNews",
  competitor: "competitiveLandscape",
  industry: "industryPulse",
  regulation: "regulatoryPolicyWatch",
  unrelated: null,
};

export type ArticleSubjectJudgment = {
  kind: ArticleSubjectKind;
  note: string;
};

/**
 * The issuer-relevance rule id in each section of `DEFAULT_ACCEPTANCE_CRITERIA`. Code-owned so it
 * needs no agent-config migration: when the winning section earns its score on issuer-agnostic rules
 * while its issuer-relevance rule is unmatched, the fit score is capped, which ranks the article
 * below better-fitting ones in its section. `industryPulse` is
 * macro/sector-wide by design and has no issuer-specific rule, and after the criteria rework
 * `regulatoryPolicyWatch` has none either. A custom config that renames these ids skips the cap.
 *
 * `competitiveLandscape` is absent by design. Its `cl-issuer-side` rule asks whether the issuer is
 * on one side of a peer's move, which a competitor-only article never satisfies, so capping on it
 * pinned every competitor story to {@link ISSUER_UNMATCHED_SCORE_CAP} whatever its quality: 49 of
 * the 56 accepted in the 2026-08-04 batch scored exactly 0.40, leaving nothing to rank them by. The
 * section needs no cap because it corroborates itself. Winning it already requires `cl-peer-named`,
 * `cl-peer-action`, and `cl-market-overlap` to all match, since all three are qualifying rules.
 *
 * `issuerPerformance` is absent for the same reason and more strongly: its gate rule
 * `pf-issuer-subject` asks whether the article's subject is the issuer itself, so a section win is
 * already a statement of issuer relevance and there is nothing left for a cap to corroborate.
 * `issuerNews` is absent on the same ground, since `in-issuer-subject` asks the same question.
 *
 * - Important: these ids must track `DEFAULT_ACCEPTANCE_CRITERIA`. They silently went stale once
 *   already, which disabled the cap entirely; `llm-classify-section.test.ts` now pins them.
 */
export const ISSUER_RELEVANCE_RULE_IDS: ReadonlySet<string> = new Set([
  "dm-market-link",
  "dt-operating-change",
  "qh-market-actor",
]);

/**
 * The rule in each section's gate that carries the section's substance rather than its topic.
 *
 * Every gate pairs a "what kind of thing is this" rule with a "what happened" rule. The second is
 * the one the issuer-named-in-title fallback may not overrule: an article naming the issuer but
 * reporting no result is not issuer performance, and one naming two companies but no transaction is
 * not a deal. Code-owned, so a custom config that renames these ids simply skips the
 * restriction.
 */
export const SECTION_DEFINING_RULE_IDS: ReadonlySet<string> = new Set([
  "ip-macro-move",
  "pf-reported-result",
  "in-material-development",
  "cl-peer-action",
  "dm-corporate-action",
  "rp-regulatory-topic",
  "dt-tech-subject",
  "qh-single-fact",
]);

/**
 * Fit-score ceiling for a section won on issuer-agnostic rules while its issuer-relevance rule is
 * unmatched.
 *
 * - Important: content-generation applies no minimum score, so this only de-ranks the item within
 *   its section (`select-articles.ts` sorts by score and keeps the top N). It does not stop the item
 *   shipping. An earlier comment here claimed a 0.7 ship line in content-generation; no such
 *   threshold exists.
 */
export const ISSUER_UNMATCHED_SCORE_CAP = 0.4;

/** One per-rule judgment returned by the model. */
export type CriterionEvaluation = {
  id: string;
  matched: boolean;
  note: string;
};

/**
 * The deterministic classification derived from the model's per-rule judgments: the winning section
 * (or `null` to reject), the computed fit score, a code-composed reason, and the full breakdown.
 */
export type ArticleSectionClassification = {
  section: string | null;
  score: number;
  reason: string;
  scoreBreakdown: PostAnalysisScoreBreakdown;
};

export const articleSubjectSchema = z.object({
  subject: z.object({
    note: z.string().trim().min(1),
    kind: z.enum(ARTICLE_SUBJECT_KINDS),
  }),
});

const SUBJECT_SYSTEM_PROMPT =
  "You decide whether a news article belongs in a business newsletter for readers who follow one Indonesian listed company. Read the issuer context, then say what the article is mainly about.";

export const buildSubjectMessages = (params: {
  title: string;
  content: string;
  tickerContext: string;
}): ModelMessage[] => [
  { role: "system", content: SUBJECT_SYSTEM_PROMPT },
  {
    role: "user",
    content: [
      params.tickerContext,
      "",
      ARTICLE_SUBJECT_GATE_TEXT,
      "",
      `Article title: ${params.title}`,
      "",
      "Article content:",
      params.content.slice(0, MAX_CONTENT_CHARS),
    ].join("\n"),
  },
];

/**
 * Builds the model output schema for one classification, constraining rule ids to the configured
 * set so the model cannot reference an unknown rule.
 *
 * @param criterionIds - Every configured rule id (deduplicated).
 * @returns A zod object schema requiring one `{ id, matched, note }` judgment per rule.
 */
export const buildEvaluationSchema = (criterionIds: string[]) =>
  z.object({
    evaluations: z.array(
      z.object({
        id: z.enum(criterionIds as unknown as [string, ...string[]]),
        matched: z.boolean(),
        // Deliberately uncapped. A note is diagnostic text, and `generateObject` validates before
        // this agent sees the response, so a cap here does not trim a long note: it throws, the
        // per-article catch in `run.ts` turns the throw into `null`, and the article is dropped
        // without a section. Verbosity varies by model, so the cap silently cost articles whenever
        // the configured model wrote at length. Length is bounded at persist time by
        // `NOTE_DISPLAY_LIMIT` instead.
        note: z.string().trim().min(1),
      }),
    ),
  });

const SYSTEM_PROMPT = [
  "You are an editorial classifier for an industry newsletter.",
  'Each criterion is an inclusion rule phrased as "Include if the article ...".',
  "For EACH rule decide whether the article satisfies its condition (matched true or false).",
  "In the note, cite the specific article detail that satisfies the rule (for a match) or state",
  "what is missing (for a miss) — do not restate the rule.",
  "Keep each note under 240 characters: one sentence naming the detail, not a paragraph.",
  "Do NOT choose a section or a score; those are computed from your judgments.",
  "Judge every rule independently and return exactly one judgment per rule.",
].join(" ");

/**
 * Renders the inclusion rules grouped by section (with each section's human label) for the prompt,
 * substituting each rule's ticker placeholders from `ticker` (fallbacks apply when it is `null`).
 *
 * @param acceptanceCriteria - Per-section rules from agent config.
 * @param ticker - Per-article ticker context, or `null` for ticker-agnostic articles.
 * @returns A prompt block listing each section and its `- <id>: <text>` rules.
 */
const renderCriteria = (
  acceptanceCriteria: AcceptanceCriteriaRule[],
  ticker: AnalysisTickerContext | null,
): string => {
  const labelById = new Map<string, string>(
    MEDIAPULSE_NEWSLETTER_SECTIONS.map((section) => [
      section.id,
      section.label,
    ]),
  );

  return acceptanceCriteria
    .map((rule) => {
      const label = labelById.get(rule.section) ?? rule.section;
      const rules = rule.criteria
        .map(
          (criterion) =>
            `  - ${criterion.id}: ${substituteTickerPlaceholders(criterion.text, ticker)}`,
        )
        .join("\n");

      return `${rule.section} (${label}):\n${rules}`;
    })
    .join("\n\n");
};

/**
 * Renders the issuer the article was collected for into a one-line prompt block.
 *
 * @param ticker - Per-article ticker context from `analysis.get`, or `null` when ticker-agnostic.
 * @returns A single context line, or `null` when there is no issuer to describe.
 */
export const renderArticleTickerContext = (
  ticker: AnalysisTickerContext | null,
): string | null => {
  if (ticker === null) {
    return null;
  }

  const descriptors: string[] = [];
  if (ticker.sector) {
    descriptors.push(`sector ${ticker.sector}`);
  }
  if (ticker.industry) {
    descriptors.push(`industry ${ticker.industry}`);
  }
  if (ticker.subIndustry) {
    descriptors.push(`sub-industry ${ticker.subIndustry}`);
  }
  if (ticker.businessActivity) {
    descriptors.push(`main business ${ticker.businessActivity}`);
  }
  const descriptorText =
    descriptors.length > 0 ? ` — ${descriptors.join(", ")}` : "";

  const lines = [
    `Issuer context: this article was collected for ${ticker.symbol} (${ticker.name})${descriptorText}. Newsletter sections are defined relative to this issuer and its industry.`,
    `${ticker.symbol} is listed on the Indonesia Stock Exchange and its home market is Indonesia. Judge every rule about a market, a regulator, or a competitor against that market unless the article ties another country to it.`,
  ];

  if (ticker.aliases.length > 0) {
    lines.push(
      `The issuer also trades under these names, brands, and subsidiaries: ${ticker.aliases.join(", ")}. News about any of them is news about ${ticker.symbol} itself, not about a competitor. This list names only the best-known ones: a subsidiary, parent, or other company in the same corporate group counts as the issuer even when it is absent here and is listed separately on the exchange under its own symbol.`,
    );
  }

  if (ticker.competitors.length > 0) {
    const peers = ticker.competitors.map((competitor) =>
      competitor.aliases.length > 0
        ? `${competitor.name} (${competitor.aliases.join(", ")})`
        : competitor.name,
    );
    lines.push(
      `Known competitors of the issuer: ${peers.join("; ")}. A subsidiary, brand, or other company in a competitor's corporate group is that competitor, even when it trades under its own name and its own exchange symbol: news about Telekom Contoh's Contohnet is news about Telekom Contoh. Other operators in the same market count as competitors too, even when absent from this list.`,
    );
  }

  if (ticker.regulators.length > 0) {
    const bodies = ticker.regulators.map((regulator) =>
      regulator.aliases.length > 0
        ? `${regulator.name} (${regulator.aliases.join(", ")})`
        : regulator.name,
    );
    lines.push(
      `Government bodies that regulate the issuer: ${bodies.join("; ")}. Most of them also supervise other industries, so a rule, programme, tariff, quota, or permit decision of theirs counts only when it governs how companies in ${ticker.symbol}'s own industry operate. A rule for listed companies or the stock market in general, or for another industry the same body supervises, does not count. Other bodies with authority over ${ticker.symbol}'s industry count the same way, even when absent from this list.`,
    );
  }

  return lines.join("\n");
};

/**
 * Builds the chat messages for one article classification call.
 *
 * @param params - Article title/content, the acceptance criteria, and optional issuer context.
 * @returns System + user messages for `generateObject`.
 */
export const buildSectionClassificationMessages = (params: {
  title: string;
  content: string;
  acceptanceCriteria: AcceptanceCriteriaRule[];
  ticker?: AnalysisTickerContext | null;
  tickerContext?: string;
  brief?: string;
}): ModelMessage[] => {
  const truncatedContent = params.content.slice(0, MAX_CONTENT_CHARS);
  const systemPrompt = applyContractBrief(
    SYSTEM_PROMPT,
    params.brief !== undefined ? { brief: params.brief } : undefined,
  );
  const userContent = [
    "Newsletter sections and inclusion rules:",
    renderCriteria(params.acceptanceCriteria, params.ticker ?? null),
    "",
    ...(params.tickerContext ? [params.tickerContext, ""] : []),
    `Article title: ${params.title}`,
    "",
    "Article content:",
    truncatedContent,
  ].join("\n");

  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: userContent },
  ];
};

/**
 * Hashes the inclusion-rule set so persisted breakdowns record which criteria version scored them.
 *
 * @param acceptanceCriteria - Per-section rules from agent config.
 * @returns A short hex digest over the section/id/text/qualifying of every rule, in config order.
 */
export const criteriaHash = (
  acceptanceCriteria: AcceptanceCriteriaRule[],
): string => {
  const canonical = flattenAcceptanceCriteria(acceptanceCriteria).map(
    (criterion) => [
      criterion.section,
      criterion.id,
      criterion.text,
      criterion.qualifying,
    ],
  );

  return createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex")
    .slice(0, 12);
};

/**
 * Truncates a composed reason to the contract limit without dropping below one character.
 *
 * @param reason - The composed reason.
 * @returns The reason capped at {@link MAX_REASON_CHARS}.
 */
const capReason = (reason: string): string =>
  reason.length > MAX_REASON_CHARS ? reason.slice(0, MAX_REASON_CHARS) : reason;

export type ScoringContext = {
  subject?: ArticleSubjectJudgment | null;
  issuerNamedInArticle?: boolean;
  issuerNamedInTitle?: boolean;
  foreignSymbolHomonym?: boolean;
  excludedSections?: ReadonlySet<string>;
  nonNewsClass?: NonNewsClass | null;
};

const rejectionReason = (params: {
  nonNewsClass: NonNewsClass | null;
  foreignSymbolHomonym: boolean;
  noRuleJudged: boolean;
  subjectRequired: boolean;
  subject: ArticleSubjectJudgment | null;
  issuerSubjectUnnamed: boolean;
  noSectionQualified: boolean;
}): string => {
  if (params.nonNewsClass !== null) {
    return NON_NEWS_REJECTION_REASONS[params.nonNewsClass];
  }
  if (params.foreignSymbolHomonym) {
    return "Rejected — ticker symbol collision: the article binds this symbol to a company listed on another exchange, not to the issuer.";
  }
  if (params.subjectRequired && params.subject === null) {
    return "Rejected — no main-subject verdict: the model did not say what the article is about, so it failed closed.";
  }
  if (params.issuerSubjectUnnamed) {
    return "Rejected — the model called the issuer the subject, but the article never names the issuer or its known names.";
  }
  if (
    params.subject !== null &&
    !RELEVANT_SUBJECT_KINDS.has(params.subject.kind)
  ) {
    return `Rejected — not about the issuer's business: ${clampNote(params.subject.note).replace(/[.\s]+$/u, "")}.`;
  }
  if (params.noRuleJudged) {
    return "Model returned no rule judgments; rejected without a verdict.";
  }

  return params.noSectionQualified
    ? "No section met its qualifying rules; rejected."
    : "No inclusion rule matched in any section; rejected.";
};

export const scoreFromEvaluations = (
  evaluations: CriterionEvaluation[],
  acceptanceCriteria: AcceptanceCriteriaRule[],
  context: ScoringContext = {},
): ArticleSectionClassification => {
  const subjectRequired = context.subject !== undefined;
  const subject = context.subject ?? null;
  const nonNewsClass = context.nonNewsClass ?? null;
  const foreignSymbolHomonym = context.foreignSymbolHomonym ?? false;
  const excludedSections = new Set([
    ...(context.excludedSections ?? []),
    ...(subject === null ? [] : SECTIONS_CLOSED_TO_SUBJECT[subject.kind]),
  ]);
  const flat = flattenAcceptanceCriteria(acceptanceCriteria);
  const evaluationById = new Map<string, CriterionEvaluation>(
    evaluations.map((evaluation) => [evaluation.id, evaluation]),
  );
  const labelById = new Map<string, string>(
    MEDIAPULSE_NEWSLETTER_SECTIONS.map((section) => [
      section.id,
      section.label,
    ]),
  );

  const isMatched = (id: string): boolean =>
    evaluationById.get(id)?.matched === true;
  const noteFor = (id: string): string =>
    clampNote(evaluationById.get(id)?.note ?? MISSING_EVALUATION_NOTE);

  const presentSections = NEWSLETTER_SECTION_PRECEDENCE.filter(
    (sectionId) =>
      !excludedSections.has(sectionId) &&
      flat.some((criterion) => criterion.section === sectionId),
  );

  const tallies = presentSections.map((sectionId) => {
    const sectionCriteria = flat.filter(
      (criterion) => criterion.section === sectionId,
    );
    const gate = sectionCriteria.filter((criterion) => criterion.qualifying);
    const total = sectionCriteria.length;
    const matched = sectionCriteria.filter((criterion) =>
      isMatched(criterion.id),
    ).length;

    return {
      section: sectionId,
      matched,
      total,
      fraction: total > 0 ? matched / total : 0,
      hasGate: gate.length > 0,
      qualified:
        gate.length > 0 && gate.every((criterion) => isMatched(criterion.id)),
    };
  });

  const qualified = tallies.filter((tally) => tally.qualified);
  const anyGateDefined = tallies.some((tally) => tally.hasGate);

  const definingRuleSatisfied = (sectionId: string): boolean =>
    flat
      .filter(
        (criterion) =>
          criterion.section === sectionId &&
          SECTION_DEFINING_RULE_IDS.has(criterion.id),
      )
      .every((criterion) => isMatched(criterion.id));

  const issuerSubjectUnnamed =
    subject?.kind === "issuer" && context.issuerNamedInArticle === false;
  const subjectRelevant =
    subject !== null &&
    RELEVANT_SUBJECT_KINDS.has(subject.kind) &&
    !issuerSubjectUnnamed;
  const fallbackAllowed =
    subjectRelevant ||
    (subject === null && (context.issuerNamedInTitle ?? false));

  let winner = qualified[0];
  if (winner === undefined && !anyGateDefined) {
    for (const tally of tallies) {
      if (winner === undefined || tally.fraction > winner.fraction) {
        winner = tally;
      }
    }
  }
  if (winner === undefined && anyGateDefined && fallbackAllowed) {
    for (const tally of tallies) {
      if (
        tally.fraction < MIN_ISSUER_FALLBACK_FRACTION ||
        !definingRuleSatisfied(tally.section)
      ) {
        continue;
      }
      if (winner === undefined || tally.fraction > winner.fraction) {
        winner = tally;
      }
    }
  }
  if (winner === undefined && subjectRelevant) {
    winner = tallies.find(
      (tally) => tally.section === SUBJECT_HOME_SECTION[subject.kind],
    );
  }

  const sections = tallies.map((tally) => ({
    section: tally.section,
    matched: tally.matched,
    total: tally.total,
    qualified: tally.qualified,
  }));
  const hash = criteriaHash(acceptanceCriteria);
  const criteriaBreakdown = flat.map((criterion) => ({
    id: criterion.id,
    section: criterion.section,
    text: criterion.text,
    qualifying: criterion.qualifying,
    matched: isMatched(criterion.id),
    note: noteFor(criterion.id),
  }));

  const issuerRelevance = subjectRequired
    ? {
        matched: subjectRelevant,
        note:
          subject === null ? MISSING_EVALUATION_NOTE : clampNote(subject.note),
        ...(subject === null ? {} : { subject: subject.kind }),
        overridden: false,
      }
    : undefined;

  const issuerRelevanceRejected =
    foreignSymbolHomonym ||
    nonNewsClass !== null ||
    (subjectRequired && !subjectRelevant);
  const noRuleJudged =
    flat.length > 0 &&
    flat.every((criterion) => !evaluationById.has(criterion.id));
  if (issuerRelevanceRejected || winner === undefined || winner.matched === 0) {
    return {
      section: null,
      score: 0,
      reason: rejectionReason({
        nonNewsClass,
        foreignSymbolHomonym,
        noRuleJudged,
        subjectRequired,
        subject,
        issuerSubjectUnnamed,
        noSectionQualified: winner === undefined && anyGateDefined,
      }),
      scoreBreakdown: {
        section: null,
        matched: 0,
        total: 0,
        criteriaHash: hash,
        criteria: criteriaBreakdown,
        sections,
        ...(issuerRelevance !== undefined ? { issuerRelevance } : {}),
      },
    };
  }

  const winnerCriteria = criteriaBreakdown.filter(
    (criterion) => criterion.section === winner.section,
  );

  const winnerIssuerRule = winnerCriteria.find((criterion) =>
    ISSUER_RELEVANCE_RULE_IDS.has(criterion.id),
  );
  const issuerRelevanceUnmatched =
    winnerIssuerRule !== undefined && !isMatched(winnerIssuerRule.id);
  const score = issuerRelevanceUnmatched
    ? Math.min(winner.fraction, ISSUER_UNMATCHED_SCORE_CAP)
    : winner.fraction;

  const label = labelById.get(winner.section) ?? winner.section;
  const matchedIds = winnerCriteria
    .filter((criterion) => criterion.matched)
    .map((criterion) => criterion.id);
  const missed = winnerCriteria.filter((criterion) => !criterion.matched);
  const matchedText =
    matchedIds.length > 0 ? ` (${matchedIds.join(", ")})` : "";
  const missedText =
    missed.length > 0
      ? ` Missed: ${missed
          .map((criterion) => `${criterion.id} (${criterion.note})`)
          .join(", ")}.`
      : "";
  const issuerCapText =
    issuerRelevanceUnmatched && winnerIssuerRule !== undefined
      ? ` Issuer-relevance rule ${winnerIssuerRule.id} unmatched; fit score capped at ${ISSUER_UNMATCHED_SCORE_CAP.toFixed(2)}.`
      : "";
  const subjectText = subject === null ? "" : ` Main subject: ${subject.kind}.`;
  const runnersUp = qualified
    .filter((tally) => tally.section !== winner.section)
    .map((tally) => tally.section);
  const selectionText = winner.qualified
    ? ` Chosen as the most specific qualifying section${runnersUp.length > 0 ? ` over ${runnersUp.join(", ")}` : ""}.`
    : " No section met its qualifying rules; chosen on matched fraction.";
  const reason = capReason(
    `${label} — matched ${winner.matched}/${winner.total}${matchedText}.${selectionText}${subjectText}${missedText}${issuerCapText}`,
  );

  return {
    section: winner.section,
    score,
    reason,
    scoreBreakdown: {
      section: winner.section,
      matched: winner.matched,
      total: winner.total,
      criteriaHash: hash,
      criteria: criteriaBreakdown,
      sections,
      ...(issuerRelevance !== undefined ? { issuerRelevance } : {}),
    },
  };
};

export const rejectEmptySource = (
  acceptanceCriteria: AcceptanceCriteriaRule[],
): ArticleSectionClassification => ({
  section: null,
  score: 0,
  reason: "Rejected — no description or content to classify.",
  scoreBreakdown: {
    section: null,
    matched: 0,
    total: 0,
    criteriaHash: criteriaHash(acceptanceCriteria),
    criteria: [],
    sections: [],
  },
});

export const sectionsClosedToSource = (params: {
  url: string | null | undefined;
  requireIssuerRelevance: boolean;
  issuerNamedInArticle: boolean;
}): ReadonlySet<string> => {
  const closed = new Set<string>();
  if (isUserGeneratedHost(params.url)) {
    closed.add("issuerPerformance");
  }
  if (params.requireIssuerRelevance && !params.issuerNamedInArticle) {
    for (const section of ISSUER_SECTIONS) {
      closed.add(section);
    }
  }

  return closed;
};

export const classifyArticleSection = async (params: {
  apiKey: string;
  baseUrl: string;
  model: string;
  relevanceModel: string;
  title: string;
  content: string;
  url?: string | null;
  acceptanceCriteria: AcceptanceCriteriaRule[];
  ticker?: AnalysisTickerContext | null;
  tickerContext?: string;
  brief?: string;
  onUsage?: OnLlmUsage;
}): Promise<ArticleSectionClassification> => {
  const tickerContext = params.tickerContext;
  const requireIssuerRelevance = tickerContext !== undefined;
  const missingSubject = requireIssuerRelevance ? null : undefined;

  const nonNews = nonNewsContentClass(params.title, params.content);
  if (nonNews !== null) {
    return scoreFromEvaluations([], params.acceptanceCriteria, {
      subject: missingSubject,
      nonNewsClass: nonNews,
    });
  }

  if (
    namesForeignSymbolHomonym(
      `${params.title}\n${params.content}`,
      params.ticker ?? null,
    )
  ) {
    return scoreFromEvaluations([], params.acceptanceCriteria, {
      subject: missingSubject,
      foreignSymbolHomonym: true,
    });
  }

  const openai = createOpenAI({
    apiKey: params.apiKey,
    baseURL: params.baseUrl,
  });
  const recordUsage = (usage: Parameters<typeof extractLlmUsage>[0]): void => {
    const extracted = extractLlmUsage(usage);
    if (extracted !== undefined) {
      params.onUsage?.(extracted);
    }
  };

  const issuerNamedInArticle = textNamesIssuer(
    `${params.title}\n${params.content}`,
    params.ticker ?? null,
  );

  let subject: ArticleSubjectJudgment | undefined;
  if (tickerContext !== undefined) {
    const judged = await generateObject({
      model: openai(params.relevanceModel),
      schema: articleSubjectSchema,
      messages: buildSubjectMessages({
        title: params.title,
        content: params.content,
        tickerContext,
      }),
    });
    recordUsage(judged.usage);
    subject = judged.object.subject;
    if (
      !RELEVANT_SUBJECT_KINDS.has(subject.kind) ||
      (subject.kind === "issuer" && !issuerNamedInArticle)
    ) {
      return scoreFromEvaluations([], params.acceptanceCriteria, {
        subject,
        issuerNamedInArticle,
      });
    }
  }

  const ruleIds = new Set(
    flattenAcceptanceCriteria(params.acceptanceCriteria).map(
      (criterion) => criterion.id,
    ),
  );
  const messages = buildSectionClassificationMessages({
    title: params.title,
    content: params.content,
    acceptanceCriteria: params.acceptanceCriteria,
    ticker: params.ticker ?? null,
    ...(tickerContext ? { tickerContext } : {}),
    ...(params.brief !== undefined ? { brief: params.brief } : {}),
  });
  const schema = buildEvaluationSchema([...ruleIds]);

  const askOnce = async (): Promise<CriterionEvaluation[]> => {
    const result = await generateObject({
      model: openai(params.model),
      schema,
      messages,
    });
    recordUsage(result.usage);

    return result.object.evaluations;
  };

  let evaluations = await askOnce();
  if (
    ruleIds.size > 0 &&
    !evaluations.some((evaluation) => ruleIds.has(evaluation.id))
  ) {
    evaluations = await askOnce();
  }

  return scoreFromEvaluations(evaluations, params.acceptanceCriteria, {
    subject,
    issuerNamedInArticle,
    issuerNamedInTitle: titleNamesIssuer(params.title, params.ticker ?? null),
    excludedSections: sectionsClosedToSource({
      url: params.url,
      requireIssuerRelevance,
      issuerNamedInArticle,
    }),
  });
};
