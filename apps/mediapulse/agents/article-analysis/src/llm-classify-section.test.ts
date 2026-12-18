import {
  ARTICLE_SUBJECT_KINDS,
  type ArticleSubjectKind,
} from "@workspace/agent-data-api-contract";
import { describe, expect, it } from "vitest";

import type { AcceptanceCriteriaRule } from "./config-schema.js";
import {
  articleAnalysisConfigSchema,
  flattenAcceptanceCriteria,
} from "./config-schema.js";
import {
  ARTICLE_SUBJECT_GATE_TEXT,
  articleSubjectSchema,
  buildEvaluationSchema,
  buildSectionClassificationMessages,
  buildSubjectMessages,
  criteriaHash,
  ISSUER_RELEVANCE_RULE_IDS,
  SECTION_DEFINING_RULE_IDS,
  MAX_CONTENT_CHARS,
  rejectEmptySource,
  renderArticleTickerContext,
  scoreFromEvaluations,
  sectionsClosedToSource,
  type ArticleSubjectJudgment,
  type CriterionEvaluation,
} from "./llm-classify-section.js";

/** Two sections, five rules each, in canonical display order (industryPulse before competitive). */
const criteria: AcceptanceCriteriaRule[] = [
  {
    section: "industryPulse",
    criteria: [
      { id: "ip1", text: "Include if macro.", qualifying: false },
      { id: "ip2", text: "Include if multi-issuer.", qualifying: false },
      { id: "ip3", text: "Include if significant.", qualifying: false },
      { id: "ip4", text: "Include if forward-looking.", qualifying: false },
      { id: "ip5", text: "Include if cited.", qualifying: false },
    ],
  },
  {
    section: "competitiveLandscape",
    criteria: [
      { id: "cl1", text: "Include if a peer is named.", qualifying: false },
      { id: "cl2", text: "Include if positioning shifts.", qualifying: false },
      { id: "cl3", text: "Include if issuer-relevant.", qualifying: false },
      { id: "cl4", text: "Include if it compares rivals.", qualifying: false },
      { id: "cl5", text: "Include if recent.", qualifying: false },
    ],
  },
];

const allIds = criteria.flatMap((rule) =>
  rule.criteria.map((criterion) => criterion.id),
);

/** Marks the given ids matched; every other configured id is left unmatched. */
const evaluate = (matchedIds: string[]): CriterionEvaluation[] =>
  allIds.map((id) => ({
    id,
    matched: matchedIds.includes(id),
    note: matchedIds.includes(id) ? "evidence present" : "absent",
  }));

const subjectOf = (
  kind: ArticleSubjectKind,
  note = `about the ${kind}`,
): ArticleSubjectJudgment => ({ kind, note });

describe("buildSectionClassificationMessages", () => {
  it("includes the grouped rules, labels, title, and content", () => {
    const messages = buildSectionClassificationMessages({
      title: "Acme buys Globex",
      content: "Acme announced an acquisition.",
      acceptanceCriteria: criteria,
    });
    const system = messages[0]!;
    const user = messages[1]!;

    expect(system.role).toBe("system");
    expect(String(user.content)).toContain(
      "competitiveLandscape (Competitive Landscape):",
    );
    expect(String(user.content)).toContain(
      "  - cl1: Include if a peer is named.",
    );
    expect(String(user.content)).toContain("Acme buys Globex");
    expect(String(user.content)).toContain("Acme announced an acquisition.");
  });

  it("substitutes ticker placeholders in the rendered rules", () => {
    const messages = buildSectionClassificationMessages({
      title: "Coffee bean prices climb",
      content: "Arabica futures rose.",
      acceptanceCriteria: [
        {
          section: "industryPulse",
          criteria: [
            {
              id: "ip-x",
              text: "Include if it moves {{INDUSTRY}} for {{TICKER}}.",
              qualifying: false,
            },
          ],
        },
      ],
      ticker: {
        symbol: "ZZAA",
        name: "PT MerekSatu Kopi Indonesia Tbk",
        sector: "Barang Konsumen Primer",
        industry: "Minuman",
        subIndustry: "Minuman Ringan",
        businessActivity: "Bisnis Kedai Kopi",
        aliases: [],
        competitors: [],
        regulators: [],
      },
    });
    const user = messages[1]!;

    expect(String(user.content)).toContain(
      "  - ip-x: Include if it moves Minuman for ZZAA.",
    );
    expect(String(user.content)).not.toContain("{{INDUSTRY}}");
  });

  it("falls back to generic phrasing when no ticker is provided", () => {
    const messages = buildSectionClassificationMessages({
      title: "Coffee bean prices climb",
      content: "Arabica futures rose.",
      acceptanceCriteria: [
        {
          section: "industryPulse",
          criteria: [
            {
              id: "ip-x",
              text: "Include if it moves {{INDUSTRY}} for {{TICKER}}.",
              qualifying: false,
            },
          ],
        },
      ],
    });
    const user = messages[1]!;

    expect(String(user.content)).toContain(
      "  - ip-x: Include if it moves the issuer's industry for the issuer.",
    );
  });

  it("includes the issuer context line when tickerContext is provided", () => {
    const messages = buildSectionClassificationMessages({
      title: "Rival bank cuts rates",
      content: "A competitor lowered rates.",
      acceptanceCriteria: criteria,
      tickerContext: "Issuer context: collected for ZZAB.",
    });
    const user = messages[1]!;

    expect(String(user.content)).toContain(
      "Issuer context: collected for ZZAB.",
    );
  });

  it("leaves the main-subject question to its own call, even with issuer context", () => {
    const messages = buildSectionClassificationMessages({
      title: "Rival bank cuts rates",
      content: "A competitor lowered rates.",
      acceptanceCriteria: criteria,
      tickerContext: "Issuer context: collected for ZZAB.",
    });
    const user = String(messages[1]!.content);
    const system = String(messages[0]!.content);

    expect(user).not.toContain(ARTICLE_SUBJECT_GATE_TEXT);
    expect(user).not.toContain("decide what the article is mainly about");
    expect(system).not.toContain("mainly about");
  });

  it("appends the product_contract block to the system prompt when a brief is present", () => {
    const withBrief = buildSectionClassificationMessages({
      title: "Acme buys Globex",
      content: "Acme announced an acquisition.",
      acceptanceCriteria: criteria,
      brief: "Focus on Indonesian banking sector dynamics.",
    });
    const withoutBrief = buildSectionClassificationMessages({
      title: "Acme buys Globex",
      content: "Acme announced an acquisition.",
      acceptanceCriteria: criteria,
    });

    expect(String(withBrief[0]!.content)).toContain("<product_contract>");
    expect(String(withBrief[0]!.content)).toContain(
      "Focus on Indonesian banking sector dynamics.",
    );
    expect(String(withoutBrief[0]!.content)).not.toContain("product_contract");
  });

  it("truncates long content to MAX_CONTENT_CHARS", () => {
    const longContent = "x".repeat(MAX_CONTENT_CHARS + 500);
    const messages = buildSectionClassificationMessages({
      title: "t",
      content: longContent,
      acceptanceCriteria: criteria,
    });
    const user = messages[1]!;

    expect(String(user.content)).not.toContain(
      "x".repeat(MAX_CONTENT_CHARS + 1),
    );
  });
});

describe("buildSubjectMessages", () => {
  it("asks the main-subject question with the issuer context, title, and content", () => {
    const messages = buildSubjectMessages({
      title: "Rival bank cuts rates",
      content: "A competitor lowered rates.",
      tickerContext: "Issuer context: collected for ZZAB.",
    });
    const user = String(messages[1]!.content);

    expect(messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(user).toContain("Issuer context: collected for ZZAB.");
    expect(user).toContain(ARTICLE_SUBJECT_GATE_TEXT);
    expect(user).toContain("Article title: Rival bank cuts rates");
    expect(user).toContain("A competitor lowered rates.");
  });

  it("puts the issuer context before the question and the article after it", () => {
    const user = String(
      buildSubjectMessages({
        title: "Rival bank cuts rates",
        content: "A competitor lowered rates.",
        tickerContext: "Issuer context: collected for ZZAB.",
      })[1]!.content,
    );

    expect(user.indexOf("Issuer context")).toBeLessThan(
      user.indexOf(ARTICLE_SUBJECT_GATE_TEXT),
    );
    expect(user.indexOf(ARTICLE_SUBJECT_GATE_TEXT)).toBeLessThan(
      user.indexOf("Article title:"),
    );
  });

  it("truncates long content to MAX_CONTENT_CHARS", () => {
    const user = String(
      buildSubjectMessages({
        title: "t",
        content: "x".repeat(MAX_CONTENT_CHARS + 500),
        tickerContext: "Issuer context: collected for ZZAB.",
      })[1]!.content,
    );

    expect(user).toContain("x".repeat(MAX_CONTENT_CHARS));
    expect(user).not.toContain("x".repeat(MAX_CONTENT_CHARS + 1));
  });
});

describe("ARTICLE_SUBJECT_GATE_TEXT", () => {
  it("offers every subject kind as a choice", () => {
    for (const kind of ARTICLE_SUBJECT_KINDS) {
      expect(ARTICLE_SUBJECT_GATE_TEXT).toContain(`- ${kind}:`);
    }
  });

  it("counts another country's market as unrelated", () => {
    expect(ARTICLE_SUBJECT_GATE_TEXT).toContain(
      "another country's market with no stated tie to Indonesia",
    );
  });
});

describe("articleSubjectSchema", () => {
  it("accepts every subject kind", () => {
    for (const kind of ARTICLE_SUBJECT_KINDS) {
      expect(
        articleSubjectSchema.parse({ subject: { kind, note: "a subject" } })
          .subject.kind,
      ).toBe(kind);
    }
  });

  it("rejects an unknown kind", () => {
    expect(() =>
      articleSubjectSchema.parse({
        subject: { kind: "market", note: "a subject" },
      }),
    ).toThrow();
  });

  it("rejects a blank note", () => {
    expect(() =>
      articleSubjectSchema.parse({ subject: { kind: "issuer", note: "  " } }),
    ).toThrow();
  });
});

describe("ISSUER_RELEVANCE_RULE_IDS", () => {
  it("references only ids that exist in the seeded criteria", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const seededIds = new Set(
      flattenAcceptanceCriteria(config.acceptanceCriteria).map(
        (criterion) => criterion.id,
      ),
    );

    for (const ruleId of ISSUER_RELEVANCE_RULE_IDS) {
      expect(seededIds.has(ruleId)).toBe(true);
    }
  });

  it("covers every capped section exactly once, and never competitiveLandscape", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const coveredSections = flattenAcceptanceCriteria(config.acceptanceCriteria)
      .filter((criterion) => ISSUER_RELEVANCE_RULE_IDS.has(criterion.id))
      .map((criterion) => criterion.section);

    expect(coveredSections).toEqual([
      "dealsAndMovements",
      "disruptorsOrTech",
      "quickHits",
    ]);
  });

  it("leaves competitiveLandscape uncapped because its own gate corroborates it", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const qualifyingIds = flattenAcceptanceCriteria(config.acceptanceCriteria)
      .filter(
        (criterion) =>
          criterion.section === "competitiveLandscape" && criterion.qualifying,
      )
      .map((criterion) => criterion.id);

    expect(ISSUER_RELEVANCE_RULE_IDS.has("cl-issuer-side")).toBe(false);
    expect(qualifyingIds).toEqual([
      "cl-peer-named",
      "cl-peer-action",
      "cl-market-overlap",
    ]);
  });
});

describe("SECTION_DEFINING_RULE_IDS", () => {
  it("names exactly one qualifying rule in every seeded section", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const criteria = flattenAcceptanceCriteria(config.acceptanceCriteria);
    const bySection = new Map<string, string[]>();
    for (const criterion of criteria) {
      if (!SECTION_DEFINING_RULE_IDS.has(criterion.id)) {
        continue;
      }
      bySection.set(criterion.section, [
        ...(bySection.get(criterion.section) ?? []),
        criterion.id,
      ]);

      expect(
        criterion.qualifying,
        `defining rule '${criterion.id}' must be qualifying`,
      ).toBe(true);
    }

    for (const section of new Set(criteria.map((c) => c.section))) {
      expect(
        bySection.get(section)?.length,
        `section '${section}' must name exactly one defining rule`,
      ).toBe(1);
    }
  });
});

describe("renderArticleTickerContext", () => {
  it("renders the issuer and its business descriptors", () => {
    const line = renderArticleTickerContext({
      symbol: "ZZAB",
      name: "PT Bank Contoh Dua Tbk",
      sector: "Keuangan",
      industry: "Bank",
      subIndustry: "Bank",
      businessActivity: "Perbankan",
      aliases: [],
      competitors: [],
      regulators: [],
    });

    expect(line).toContain("ZZAB (PT Bank Contoh Dua Tbk)");
    expect(line).toContain("main business Perbankan");
  });

  it("states the issuer's home market so foreign coverage is judged against it", () => {
    const line = renderArticleTickerContext({
      symbol: "ZZAC",
      name: "PT Bank Contoh Tiga (Persero) Tbk",
      sector: "Keuangan",
      industry: "Bank",
      subIndustry: "Bank",
      businessActivity: "Perbankan",
      aliases: [],
      competitors: [],
      regulators: [],
    });

    expect(line).toContain("home market is Indonesia");
    expect(line).toContain("Indonesia Stock Exchange");
  });

  it("names the issuer's own brands so they are not read as competitors", () => {
    const line = renderArticleTickerContext({
      symbol: "ZZAD",
      name: "PT Contoh Empat (Persero) Tbk",
      sector: "Infrastruktur",
      industry: "Jasa Telekomunikasi",
      subIndustry: "Jasa Telekomunikasi Terintegrasi",
      businessActivity: "Penyelenggara Jaringan dan Jasa Telekom",
      aliases: ["Contoh Empat Seluler", "MerekEmpat"],
      competitors: [],
      regulators: [],
    });

    expect(line).toContain("Contoh Empat Seluler, MerekEmpat");
    expect(line).toContain("not about a competitor");
  });

  it("says the brand list is not exhaustive so a group company is still the issuer", () => {
    const line = renderArticleTickerContext({
      symbol: "ZZAD",
      name: "PT Contoh Empat (Persero) Tbk",
      sector: "Infrastruktur",
      industry: "Jasa Telekomunikasi",
      subIndustry: "Jasa Telekomunikasi Terintegrasi",
      businessActivity: "Penyelenggara Jaringan dan Jasa Telekom",
      aliases: ["Contoh Empat Seluler"],
      competitors: [],
      regulators: [],
    });

    expect(line).toContain(
      "subsidiary, parent, or other company in the same corporate group",
    );
    expect(line).toContain(
      "listed separately on the exchange under its own symbol",
    );
  });

  it("renders known competitors with the spellings they appear under", () => {
    const line = renderArticleTickerContext({
      symbol: "ZZAD",
      name: "PT Contoh Empat (Persero) Tbk",
      sector: "Infrastruktur",
      industry: "Jasa Telekomunikasi",
      subIndustry: "Jasa Telekomunikasi Terintegrasi",
      businessActivity: "Penyelenggara Jaringan dan Jasa Telekom",
      aliases: [],
      competitors: [
        { name: "Contoh Lima", aliases: ["ZZAE"] },
        { name: "Contoh Enam Telekom", aliases: ["ZZAF", "MerekEnam"] },
        { name: "Sample Corp", aliases: [] },
      ],
      regulators: [],
    });

    expect(line).toContain("Contoh Lima (ZZAE)");
    expect(line).toContain("Contoh Enam Telekom (ZZAF, MerekEnam)");
    expect(line).toContain("Sample Corp");
  });

  it("omits the brand and peer lines when the profile carries neither", () => {
    const line = renderArticleTickerContext({
      symbol: "ZZAB",
      name: "PT Bank Contoh Dua Tbk",
      sector: null,
      industry: null,
      subIndustry: null,
      businessActivity: null,
      aliases: [],
      competitors: [],
      regulators: [],
    });

    expect(line).not.toContain("also trades under");
    expect(line).not.toContain("Known competitors");
    expect(line).not.toContain("Government bodies");
  });

  it("renders the issuer's regulators with the spellings they appear under", () => {
    const line = renderArticleTickerContext({
      symbol: "ZZAG",
      name: "Contoh Tujuh Tbk",
      sector: "Energy",
      industry: "Coal, Power and Telecom Holdings",
      subIndustry: "Coal and Power with Data Centres and Telecom",
      businessActivity: "Coal mining and independent power plants",
      aliases: [],
      competitors: [],
      regulators: [
        {
          name: "Ministry of Example Affairs",
          aliases: ["Kemcon", "Kementerian Contoh"],
        },
        { name: "Bursa Contoh", aliases: [] },
      ],
    });

    expect(line).toContain(
      "Ministry of Example Affairs (Kemcon, Kementerian Contoh)",
    );
    expect(line).toContain("Indonesia Stock Exchange");
  });

  it("counts a regulator's rule only when it governs the issuer's own industry", () => {
    const line = renderArticleTickerContext({
      symbol: "ZZAG",
      name: "Contoh Tujuh Tbk",
      sector: "Energy",
      industry: "Coal Mining",
      subIndustry: "Coal Production",
      businessActivity: "Coal mining",
      aliases: [],
      competitors: [],
      regulators: [{ name: "Ministry of Example Affairs", aliases: [] }],
    });

    expect(line).toContain(
      "counts only when it governs how companies in ZZAG's own industry operate",
    );
    expect(line).toContain(
      "or for another industry the same body supervises, does not count",
    );
    expect(line).not.toContain(
      "even when the article never names the issuer or a competitor",
    );
  });

  it("returns null for ticker-agnostic rows", () => {
    expect(renderArticleTickerContext(null)).toBeNull();
  });
});

describe("issuer-title fallback and section-defining rules", () => {
  const realCriteria = () =>
    articleAnalysisConfigSchema.parse({}).acceptanceCriteria;

  const judge = (matchedIds: readonly string[]): CriterionEvaluation[] => {
    const matched = new Set(matchedIds);

    return flattenAcceptanceCriteria(realCriteria()).map((criterion) => ({
      id: criterion.id,
      matched: matched.has(criterion.id),
      note: matched.has(criterion.id) ? "evidence present" : "absent",
    }));
  };

  it("refuses issuerPerformance for a headline naming the issuer that reports no result", () => {
    const result = scoreFromEvaluations(
      judge(["pf-issuer-subject", "pf-period-stated"]),
      realCriteria(),
      { issuerNamedInTitle: true },
    );

    expect(result.section).toBeNull();
  });

  it("still admits an issuer result that clears no gate but reports a figure", () => {
    const result = scoreFromEvaluations(
      judge(["pf-reported-result", "pf-period-stated", "pf-direction-given"]),
      realCriteria(),
      { issuerNamedInTitle: true },
    );

    expect(result.section).toBe("issuerPerformance");
  });

  it("refuses dealsAndMovements for named parties with no corporate action", () => {
    const result = scoreFromEvaluations(
      judge(["dm-parties-named", "dm-terms-stated", "dm-confirmed"]),
      realCriteria(),
      { issuerNamedInTitle: true },
    );

    expect(result.section).not.toBe("dealsAndMovements");
  });

  it("leaves a config whose rules carry none of the defining ids unrestricted", () => {
    const custom: AcceptanceCriteriaRule[] = [
      {
        section: "issuerPerformance",
        criteria: [
          { id: "x1", text: "Include if issuer.", qualifying: true },
          { id: "x2", text: "Include if result.", qualifying: true },
          { id: "x3", text: "Include if period.", qualifying: false },
          { id: "x4", text: "Include if direction.", qualifying: false },
        ],
      },
    ];
    const result = scoreFromEvaluations(
      [
        { id: "x1", matched: true, note: "y" },
        { id: "x2", matched: false, note: "n" },
        { id: "x3", matched: true, note: "y" },
        { id: "x4", matched: false, note: "n" },
      ],
      custom,
      { issuerNamedInTitle: true },
    );

    expect(result.section).toBe("issuerPerformance");
  });

  it("keeps the fallback open when the main subject is the issuer", () => {
    const result = scoreFromEvaluations(
      judge(["pf-reported-result", "pf-period-stated", "pf-direction-given"]),
      realCriteria(),
      {
        subject: subjectOf("issuer"),
        issuerNamedInArticle: true,
        issuerNamedInTitle: true,
      },
    );

    expect(result.section).toBe("issuerPerformance");
  });
});

describe("buildEvaluationSchema", () => {
  it("asks only for the rule judgments, not for a main subject", () => {
    expect(Object.keys(buildEvaluationSchema(allIds).shape)).toEqual([
      "evaluations",
    ]);
  });

  it("accepts judgments referencing configured ids", () => {
    const schema = buildEvaluationSchema(allIds);
    const parsed = schema.parse({
      evaluations: [{ id: "ip1", matched: true, note: "macro move" }],
    });

    expect(parsed.evaluations[0]!.id).toBe("ip1");
  });

  it("rejects judgments referencing an unknown id", () => {
    const schema = buildEvaluationSchema(allIds);

    expect(() =>
      schema.parse({
        evaluations: [{ id: "unknown", matched: true, note: "x" }],
      }),
    ).toThrow();
  });
});

describe("scoreFromEvaluations", () => {
  it("scores one match of five as 0.2", () => {
    const result = scoreFromEvaluations(evaluate(["ip1"]), criteria);

    expect(result.section).toBe("industryPulse");
    expect(result.score).toBeCloseTo(0.2);
  });

  it("scores three matches of five as 0.6", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip3", "ip4"]),
      criteria,
    );

    expect(result.section).toBe("industryPulse");
    expect(result.score).toBeCloseTo(0.6);
  });

  it("scores all five matches as 1", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip2", "ip3", "ip4", "ip5"]),
      criteria,
    );

    expect(result.score).toBe(1);
  });

  it("assigns the section with the highest matched fraction (argmax)", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "cl1", "cl2", "cl3"]),
      criteria,
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.score).toBeCloseTo(0.6);
  });

  it("breaks ties toward the more specific section, not display order", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip2", "cl1", "cl2"]),
      criteria,
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.score).toBeCloseTo(0.4);
  });

  it("rejects when no rule matches in any section", () => {
    const result = scoreFromEvaluations(evaluate([]), criteria);

    expect(result.section).toBeNull();
    expect(result.score).toBe(0);
    expect(result.reason).toContain("No inclusion rule matched");
    expect(result.scoreBreakdown.criteria).toHaveLength(10);
    expect(
      result.scoreBreakdown.criteria.every((criterion) => !criterion.matched),
    ).toBe(true);
    expect(result.scoreBreakdown.sections).toHaveLength(2);
  });

  it("treats omitted judgments as not matched without throwing", () => {
    const partial: CriterionEvaluation[] = [
      { id: "ip1", matched: true, note: "macro" },
    ];
    const result = scoreFromEvaluations(partial, criteria);

    expect(result.section).toBe("industryPulse");
    expect(result.score).toBeCloseTo(0.2);
  });

  it("names matched and missed rules in the reason", () => {
    const result = scoreFromEvaluations(evaluate(["ip1", "ip3"]), criteria);

    expect(result.reason).toContain("Industry Pulse — matched 2/5");
    expect(result.reason).toContain("ip1");
    expect(result.reason).toContain("Missed:");
    expect(result.reason).toContain("ip2");
  });

  it("builds a self-describing breakdown for the winning section", () => {
    const result = scoreFromEvaluations(evaluate(["ip1"]), criteria);

    expect(result.scoreBreakdown.section).toBe("industryPulse");
    expect(result.scoreBreakdown.matched).toBe(1);
    expect(result.scoreBreakdown.total).toBe(5);
    expect(result.scoreBreakdown.criteria[0]).toMatchObject({
      id: "ip1",
      section: "industryPulse",
      text: "Include if macro.",
      matched: true,
    });
    expect(result.scoreBreakdown.criteriaHash).toBe(criteriaHash(criteria));
  });

  it("keeps every section's per-rule judgments, not just the winner's", () => {
    const result = scoreFromEvaluations(evaluate(["ip1", "cl2"]), criteria);
    const bySection = new Map(
      result.scoreBreakdown.criteria.map((criterion) => [
        criterion.id,
        criterion,
      ]),
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.scoreBreakdown.criteria).toHaveLength(10);
    expect(bySection.get("cl2")).toMatchObject({
      section: "competitiveLandscape",
      text: "Include if positioning shifts.",
      matched: true,
      note: "evidence present",
    });
    expect(bySection.get("cl1")).toMatchObject({
      section: "competitiveLandscape",
      matched: false,
      note: "absent",
    });
  });

  it("scopes the composed reason to the winning section only", () => {
    const result = scoreFromEvaluations(evaluate(["ip1", "cl2"]), criteria);

    expect(result.reason).toContain("Competitive Landscape — matched 1/5");
    expect(result.reason).not.toContain("ip1");
    expect(result.reason).not.toContain("ip2");
  });
});

describe("scoreFromEvaluations — qualifying gates and precedence", () => {
  /** industryPulse is gated on ip1+ip2; competitiveLandscape on cl1+cl2. */
  const gated: AcceptanceCriteriaRule[] = [
    {
      section: "industryPulse",
      criteria: [
        { id: "ip1", text: "Include if macro.", qualifying: true },
        { id: "ip2", text: "Include if market named.", qualifying: true },
        { id: "ip3", text: "Include if driver named.", qualifying: false },
        { id: "ip4", text: "Include if forward-looking.", qualifying: false },
        { id: "ip5", text: "Include if multi-issuer.", qualifying: false },
      ],
    },
    {
      section: "competitiveLandscape",
      criteria: [
        { id: "cl1", text: "Include if a peer is named.", qualifying: true },
        { id: "cl2", text: "Include if the peer acted.", qualifying: true },
        { id: "cl3", text: "Include if markets overlap.", qualifying: false },
      ],
    },
  ];

  const evaluateGated = (matchedIds: string[]): CriterionEvaluation[] =>
    gated
      .flatMap((rule) => rule.criteria.map((criterion) => criterion.id))
      .map((id) => ({
        id,
        matched: matchedIds.includes(id),
        note: matchedIds.includes(id) ? "evidence present" : "absent",
      }));

  it("prefers the qualifying section over a higher-scoring unqualified one", () => {
    const result = scoreFromEvaluations(
      evaluateGated(["ip1", "ip3", "ip4", "ip5", "cl1", "cl2"]),
      gated,
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.scoreBreakdown.matched).toBe(2);
  });

  it("prefers the more specific section when both qualify", () => {
    const result = scoreFromEvaluations(
      evaluateGated(["ip1", "ip2", "cl1", "cl2"]),
      gated,
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.reason).toContain("most specific qualifying section");
    expect(result.reason).toContain("industryPulse");
  });

  it("falls back to the catch-all when the specific gate fails", () => {
    const result = scoreFromEvaluations(
      evaluateGated(["ip1", "ip2", "cl1", "cl3"]),
      gated,
    );

    expect(result.section).toBe("industryPulse");
  });

  it("records each section's gate outcome in the breakdown", () => {
    const result = scoreFromEvaluations(
      evaluateGated(["ip1", "ip2", "cl1"]),
      gated,
    );
    const byId = new Map(
      result.scoreBreakdown.sections.map((section) => [
        section.section,
        section,
      ]),
    );

    expect(byId.get("industryPulse")?.qualified).toBe(true);
    expect(byId.get("competitiveLandscape")?.qualified).toBe(false);
  });

  it("falls back to matched fraction when no section defines a gate", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "cl1", "cl2", "cl3"]),
      criteria,
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.reason).toContain("chosen on matched fraction");
  });

  it("names a response carrying no rule judgments as such, not as a verdict", () => {
    const result = scoreFromEvaluations([], criteria);

    expect(result.section).toBeNull();
    expect(result.reason).toBe(
      "Model returned no rule judgments; rejected without a verdict.",
    );
  });

  it("still reports a real verdict when the model judged the rules and none matched", () => {
    const result = scoreFromEvaluations(evaluate([]), criteria);

    expect(result.section).toBeNull();
    expect(result.reason).not.toContain("no rule judgments");
  });

  it("rejects an article that clears no gate even when single rules matched", () => {
    const result = scoreFromEvaluations(evaluateGated(["ip3", "cl3"]), gated);

    expect(result.section).toBeNull();
    expect(result.score).toBe(0);
    expect(result.reason).toBe(
      "No section met its qualifying rules; rejected.",
    );
  });

  it("keeps an article that clears no gate when its headline names the issuer", () => {
    const rejected = scoreFromEvaluations(
      evaluateGated(["ip1", "ip3", "ip4"]),
      gated,
      { issuerNamedInTitle: false },
    );
    const kept = scoreFromEvaluations(
      evaluateGated(["ip1", "ip3", "ip4"]),
      gated,
      { issuerNamedInTitle: true },
    );

    expect(rejected.section).toBeNull();
    expect(kept.section).toBe("industryPulse");
  });

  it("keeps the headline fallback when the main subject is the issuer", () => {
    const result = scoreFromEvaluations(
      evaluateGated(["ip1", "ip3", "ip4"]),
      gated,
      {
        subject: subjectOf("issuer"),
        issuerNamedInArticle: true,
        issuerNamedInTitle: true,
      },
    );

    expect(result.section).toBe("industryPulse");
  });

  it.each([
    ["competitor", "competitiveLandscape", ["cl1", "cl3", "ip3"]],
    ["industry", "industryPulse", ["ip1", "ip3", "cl3"]],
  ] as const)(
    "routes a %s story that clears no gate to its home section",
    (kind, home, matched) => {
      const result = scoreFromEvaluations(evaluateGated([...matched]), gated, {
        subject: subjectOf(kind),
      });

      expect(result.section).toBe(home);
      expect(result.reason).toContain(
        "No section met its qualifying rules; chosen on matched fraction.",
      );
    },
  );

  it("rejects a relevant story whose home section matched no rule", () => {
    const result = scoreFromEvaluations(evaluateGated(["cl3"]), gated, {
      subject: subjectOf("industry"),
    });

    expect(result.section).toBeNull();
  });

  it("rejects a regulation story when its home section is not configured", () => {
    const result = scoreFromEvaluations(evaluateGated(["ip3", "cl3"]), gated, {
      subject: subjectOf("regulation"),
    });

    expect(result.section).toBeNull();
    expect(result.reason).toBe(
      "No section met its qualifying rules; rejected.",
    );
  });

  it("rejects an issuer-named article matching too few of a section's rules", () => {
    const result = scoreFromEvaluations(evaluateGated(["ip3", "cl3"]), gated, {
      issuerNamedInTitle: true,
    });

    expect(result.section).toBeNull();
    expect(result.reason).toContain("No section met its qualifying rules");
  });

  it("still rejects an issuer-named article when no rule matched anywhere", () => {
    const result = scoreFromEvaluations(evaluateGated([]), gated, {
      issuerNamedInTitle: true,
    });

    expect(result.section).toBeNull();
    expect(result.score).toBe(0);
  });

  it("rejects when only one of a section's two gate rules matched", () => {
    const result = scoreFromEvaluations(
      evaluateGated(["ip1", "ip3", "ip4", "ip5"]),
      gated,
    );

    expect(result.section).toBeNull();
    expect(result.reason).toContain("No section met its qualifying rules");
  });

  it("still records every section's tally when the article is rejected", () => {
    const result = scoreFromEvaluations(evaluateGated(["ip3"]), gated);
    const byId = new Map(
      result.scoreBreakdown.sections.map((section) => [
        section.section,
        section,
      ]),
    );

    expect(byId.get("industryPulse")?.matched).toBe(1);
    expect(byId.get("industryPulse")?.qualified).toBe(false);
    expect(byId.get("competitiveLandscape")?.qualified).toBe(false);
  });
});

describe("scoreFromEvaluations — main-subject verdict", () => {
  it("rejects an article whose main subject is unrelated, quoting the note", () => {
    const result = scoreFromEvaluations(evaluate(allIds), criteria, {
      subject: subjectOf("unrelated", "A football league final"),
      issuerNamedInArticle: true,
      issuerNamedInTitle: true,
    });

    expect(result.section).toBeNull();
    expect(result.score).toBe(0);
    expect(result.reason).toBe(
      "Rejected — not about the issuer's business: A football league final.",
    );
  });

  it("does not double the closing period of a note that already has one", () => {
    const result = scoreFromEvaluations(evaluate(["ip1"]), criteria, {
      subject: subjectOf("unrelated", "A celebrity's wedding. "),
    });

    expect(result.reason).toBe(
      "Rejected — not about the issuer's business: A celebrity's wedding.",
    );
  });

  it("records an unrelated verdict as unmatched in the breakdown", () => {
    const result = scoreFromEvaluations(evaluate(["ip1"]), criteria, {
      subject: subjectOf("unrelated", "A football league final"),
    });

    expect(result.scoreBreakdown.issuerRelevance).toEqual({
      matched: false,
      note: "A football league final",
      subject: "unrelated",
      overridden: false,
    });
  });

  it("fails closed when a verdict was required but is missing", () => {
    const result = scoreFromEvaluations(evaluate(allIds), criteria, {
      subject: null,
      issuerNamedInArticle: true,
      issuerNamedInTitle: true,
    });

    expect(result.section).toBeNull();
    expect(result.reason.startsWith("Rejected — no main-subject verdict")).toBe(
      true,
    );
    expect(result.scoreBreakdown.issuerRelevance).toEqual({
      matched: false,
      note: "No judgment returned; treated as not matched.",
      overridden: false,
    });
  });

  it("scores normally and records no verdict when no issuer context was given", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip3", "ip4"]),
      criteria,
    );

    expect(result.section).toBe("industryPulse");
    expect(result.score).toBeCloseTo(0.6);
    expect(result.scoreBreakdown.issuerRelevance).toBeUndefined();
    expect(result.reason).not.toContain("Main subject");
  });

  it("rejects an issuer verdict when the article never names the issuer", () => {
    const result = scoreFromEvaluations(evaluate(allIds), criteria, {
      subject: subjectOf("issuer", "The issuer's new plant"),
      issuerNamedInArticle: false,
    });

    expect(result.section).toBeNull();
    expect(result.reason).toContain(
      "the article never names the issuer or its known names",
    );
    expect(result.scoreBreakdown.issuerRelevance).toEqual({
      matched: false,
      note: "The issuer's new plant",
      subject: "issuer",
      overridden: false,
    });
  });

  it("keeps an issuer verdict when the caller did not check the article for the issuer's name", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip3", "ip4"]),
      criteria,
      { subject: subjectOf("issuer") },
    );

    expect(result.section).toBe("industryPulse");
  });

  it.each(["competitor", "industry", "regulation"] as const)(
    "keeps a %s verdict even when the article never names the issuer",
    (kind) => {
      const result = scoreFromEvaluations(
        evaluate(["ip1", "ip3", "ip4"]),
        criteria,
        { subject: subjectOf(kind), issuerNamedInArticle: false },
      );

      expect(result.section).toBe("industryPulse");
    },
  );

  it.each(["issuer", "competitor", "industry", "regulation"] as const)(
    "records a %s verdict as matched and names it in the reason",
    (kind) => {
      const result = scoreFromEvaluations(
        evaluate(["ip1", "ip3", "ip4"]),
        criteria,
        {
          subject: subjectOf(kind, `about the ${kind}`),
          issuerNamedInArticle: true,
        },
      );

      expect(result.section).toBe("industryPulse");
      expect(result.score).toBeCloseTo(0.6);
      expect(result.reason).toContain(` Main subject: ${kind}.`);
      expect(result.scoreBreakdown.issuerRelevance).toEqual({
        matched: true,
        note: `about the ${kind}`,
        subject: kind,
        overridden: false,
      });
    },
  );

  it("clamps a long subject note in the breakdown", () => {
    const result = scoreFromEvaluations(evaluate(["ip1"]), criteria, {
      subject: subjectOf("industry", "y".repeat(500)),
    });
    const note = result.scoreBreakdown.issuerRelevance?.note ?? "";

    expect(note).toHaveLength(240);
    expect(note.endsWith("…")).toBe(true);
  });
});

describe("scoreFromEvaluations — sections closed to the main subject", () => {
  const subjectCriteria: AcceptanceCriteriaRule[] = [
    {
      section: "issuerPerformance",
      criteria: [
        { id: "pf1", text: "Include if a result.", qualifying: false },
      ],
    },
    {
      section: "issuerNews",
      criteria: [
        { id: "in1", text: "Include if a development.", qualifying: false },
      ],
    },
    {
      section: "competitiveLandscape",
      criteria: [
        { id: "cl1", text: "Include if a peer acted.", qualifying: false },
      ],
    },
    {
      section: "industryPulse",
      criteria: [
        { id: "ip1", text: "Include if a macro move.", qualifying: false },
      ],
    },
  ];

  const everyRuleMatched: CriterionEvaluation[] = [
    "pf1",
    "in1",
    "cl1",
    "ip1",
  ].map((id) => ({ id, matched: true, note: "evidence present" }));

  const openSections = (subject: ArticleSubjectJudgment): string[] =>
    scoreFromEvaluations(everyRuleMatched, subjectCriteria, {
      subject,
      issuerNamedInArticle: true,
    }).scoreBreakdown.sections.map((section) => section.section);

  it("closes Competitive Landscape to an article about the issuer", () => {
    expect(openSections(subjectOf("issuer"))).toEqual([
      "issuerPerformance",
      "issuerNews",
      "industryPulse",
    ]);
  });

  it.each(["competitor", "industry", "regulation"] as const)(
    "closes both issuer sections to an article about a %s",
    (kind) => {
      expect(openSections(subjectOf(kind))).toEqual([
        "competitiveLandscape",
        "industryPulse",
      ]);
    },
  );

  it("sends a competitor story to Competitive Landscape though issuer rules matched", () => {
    const result = scoreFromEvaluations(everyRuleMatched, subjectCriteria, {
      subject: subjectOf("competitor"),
      issuerNamedInArticle: true,
    });

    expect(result.section).toBe("competitiveLandscape");
  });

  it("adds the subject's closed sections to the source's", () => {
    const result = scoreFromEvaluations(everyRuleMatched, subjectCriteria, {
      subject: subjectOf("competitor"),
      issuerNamedInArticle: true,
      excludedSections: new Set(["competitiveLandscape"]),
    });

    expect(result.section).toBe("industryPulse");
    expect(
      result.scoreBreakdown.sections.map((section) => section.section),
    ).toEqual(["industryPulse"]);
  });

  it("closes nothing when no issuer context was given", () => {
    const result = scoreFromEvaluations(everyRuleMatched, subjectCriteria);

    expect(result.section).toBe("issuerPerformance");
    expect(result.scoreBreakdown.sections).toHaveLength(4);
  });
});

describe("scoreFromEvaluations — rejection reason precedence", () => {
  it("names a non-news article first", () => {
    const result = scoreFromEvaluations([], criteria, {
      subject: null,
      nonNewsClass: "recruitment",
      foreignSymbolHomonym: true,
    });

    expect(result.reason).toContain(
      "carries no news: the article is a recruitment notice",
    );
  });

  it("names a symbol collision before a missing verdict", () => {
    const result = scoreFromEvaluations([], criteria, {
      subject: null,
      foreignSymbolHomonym: true,
    });

    expect(result.reason).toContain("ticker symbol collision");
    expect(result.reason).not.toContain("main-subject");
  });

  it("names a missing verdict before an empty rule response", () => {
    const result = scoreFromEvaluations([], criteria, { subject: null });

    expect(result.reason.startsWith("Rejected — no main-subject verdict")).toBe(
      true,
    );
  });

  it("names an unnamed issuer before an empty rule response", () => {
    const result = scoreFromEvaluations([], criteria, {
      subject: subjectOf("issuer"),
      issuerNamedInArticle: false,
    });

    expect(result.reason).toContain("never names the issuer");
  });

  it("names an unrelated subject before an empty rule response", () => {
    const result = scoreFromEvaluations([], criteria, {
      subject: subjectOf("unrelated", "A film premiere"),
    });

    expect(result.reason).toBe(
      "Rejected — not about the issuer's business: A film premiere.",
    );
  });

  it("names an empty rule response before a failed gate", () => {
    const gated: AcceptanceCriteriaRule[] = [
      {
        section: "industryPulse",
        criteria: [{ id: "ip1", text: "Include if macro.", qualifying: true }],
      },
    ];
    const result = scoreFromEvaluations([], gated, {
      subject: subjectOf("industry"),
    });

    expect(result.reason).toBe(
      "Model returned no rule judgments; rejected without a verdict.",
    );
  });

  it("names a failed gate before an article that matched nothing", () => {
    const gated: AcceptanceCriteriaRule[] = [
      {
        section: "industryPulse",
        criteria: [
          { id: "ip1", text: "Include if macro.", qualifying: true },
          { id: "ip2", text: "Include if driver named.", qualifying: false },
        ],
      },
    ];
    const result = scoreFromEvaluations(
      [
        { id: "ip1", matched: false, note: "absent" },
        { id: "ip2", matched: false, note: "absent" },
      ],
      gated,
      { subject: subjectOf("industry") },
    );

    expect(result.section).toBeNull();
    expect(result.reason).toBe(
      "No inclusion rule matched in any section; rejected.",
    );
  });
});

describe("scoreFromEvaluations — foreign symbol homonym", () => {
  it("rejects with a collision reason even when every rule matched and the subject is the issuer", () => {
    const result = scoreFromEvaluations(evaluate(allIds), criteria, {
      subject: subjectOf("issuer", "names the issuer symbol"),
      issuerNamedInArticle: true,
      issuerNamedInTitle: true,
      foreignSymbolHomonym: true,
    });

    expect(result.section).toBeNull();
    expect(result.score).toBe(0);
    expect(result.reason).toContain("ticker symbol collision");
  });

  it("prefers the collision reason over the no-judgments reason", () => {
    const result = scoreFromEvaluations([], criteria, {
      foreignSymbolHomonym: true,
    });

    expect(result.reason).toContain("ticker symbol collision");
    expect(result.reason).not.toContain("no rule judgments");
  });

  it("leaves classification untouched when no collision was detected", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip3", "ip4"]),
      criteria,
      {
        subject: subjectOf("issuer"),
        issuerNamedInArticle: true,
        foreignSymbolHomonym: false,
      },
    );

    expect(result.section).toBe("industryPulse");
  });
});

describe("scoreFromEvaluations — stock-market story", () => {
  it("rejects even when the headline names the issuer and every rule matched", () => {
    const result = scoreFromEvaluations(evaluate(allIds), criteria, {
      subject: subjectOf("issuer", "names the issuer"),
      issuerNamedInArticle: true,
      issuerNamedInTitle: true,
      nonNewsClass: "stock_market",
    });

    expect(result.section).toBeNull();
    expect(result.score).toBe(0);
    expect(result.reason).toContain("stock-market story");
    expect(result.reason).toContain("newsletters never carry");
  });

  it("keeps the carries-no-news reason for the other non-news classes", () => {
    const result = scoreFromEvaluations([], criteria, {
      subject: null,
      nonNewsClass: "recruitment",
    });

    expect(result.reason).toContain(
      "carries no news: the article is a recruitment notice",
    );
  });
});

describe("scoreFromEvaluations — excluded sections", () => {
  it("never returns a section the source is closed to", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip2", "ip3", "ip4", "ip5"]),
      criteria,
      { excludedSections: new Set(["industryPulse"]) },
    );

    expect(result.section).not.toBe("industryPulse");
  });

  it("lets the article win its next-best section rather than dropping it", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip2", "ip3", "cl1", "cl2"]),
      criteria,
      { excludedSections: new Set(["industryPulse"]) },
    );

    expect(result.section).toBe("competitiveLandscape");
  });

  it("rejects when every section the article matched is closed to it", () => {
    const result = scoreFromEvaluations(evaluate(["ip1", "ip2"]), criteria, {
      excludedSections: new Set(["industryPulse", "competitiveLandscape"]),
    });

    expect(result.section).toBeNull();
  });

  it("changes nothing when the exclusion set is empty", () => {
    const result = scoreFromEvaluations(
      evaluate(["ip1", "ip3", "ip4"]),
      criteria,
      { excludedSections: new Set() },
    );

    expect(result.section).toBe("industryPulse");
  });
});

const peerCriteria: AcceptanceCriteriaRule[] = [
  {
    section: "competitiveLandscape",
    criteria: [
      {
        id: "cl-peer-named",
        text: "Include if a peer is the main subject.",
        qualifying: true,
      },
      {
        id: "cl-peer-action",
        text: "Include if the peer acted.",
        qualifying: true,
      },
      {
        id: "cl-market-overlap",
        text: "Include if the markets overlap.",
        qualifying: true,
      },
      {
        id: "cl-relative-dynamic",
        text: "Include if standing shifted.",
        qualifying: false,
      },
      {
        id: "cl-issuer-side",
        text: "Include if the issuer is on one side.",
        qualifying: false,
      },
    ],
  },
];

const peerEvaluations = (matchedIds: string[]): CriterionEvaluation[] =>
  peerCriteria.flatMap((rule) =>
    rule.criteria.map((criterion) => ({
      id: criterion.id,
      matched: matchedIds.includes(criterion.id),
      note: matchedIds.includes(criterion.id) ? "evidence present" : "absent",
    })),
  );

describe("scoreFromEvaluations — competitor stories", () => {
  it("admits a peer-only story the main subject calls a competitor move", () => {
    const result = scoreFromEvaluations(
      peerEvaluations(["cl-peer-named", "cl-peer-action", "cl-market-overlap"]),
      peerCriteria,
      {
        subject: subjectOf("competitor", "A rival's new plant"),
        issuerNamedInArticle: false,
      },
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.score).toBeCloseTo(0.6);
    expect(result.reason).toContain(" Main subject: competitor.");
    expect(result.scoreBreakdown.issuerRelevance).toEqual({
      matched: true,
      note: "A rival's new plant",
      subject: "competitor",
      overridden: false,
    });
  });

  it("keeps a competitor story that clears only part of the gate, ranked by its matched fraction", () => {
    const result = scoreFromEvaluations(
      peerEvaluations(["cl-peer-named"]),
      peerCriteria,
      { subject: subjectOf("competitor") },
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.reason).toContain("chosen on matched fraction");
  });

  it("rejects a partial peer story when no subject verdict was required", () => {
    const result = scoreFromEvaluations(
      peerEvaluations(["cl-peer-named"]),
      peerCriteria,
    );

    expect(result.section).toBeNull();
    expect(result.reason).toBe(
      "No section met its qualifying rules; rejected.",
    );
  });

  it("rejects a story that names a peer in passing when the subject is unrelated", () => {
    const result = scoreFromEvaluations(
      peerEvaluations(["cl-peer-named", "cl-peer-action", "cl-market-overlap"]),
      peerCriteria,
      {
        subject: subjectOf("unrelated", "A city marathon sponsored by a rival"),
      },
    );

    expect(result.section).toBeNull();
    expect(result.reason).toContain("not about the issuer's business");
  });
});

describe("rejectEmptySource", () => {
  it("rejects with an empty breakdown and the current criteria hash", () => {
    const result = rejectEmptySource(criteria);

    expect(result.section).toBeNull();
    expect(result.score).toBe(0);
    expect(result.reason).toContain("no description or content");
    expect(result.scoreBreakdown.criteria).toEqual([]);
    expect(result.scoreBreakdown.sections).toEqual([]);
    expect(result.scoreBreakdown.criteriaHash).toBe(criteriaHash(criteria));
  });
});

/** A single section carrying its real issuer-relevance rule id (`dm-market-link`). */
const issuerCapCriteria: AcceptanceCriteriaRule[] = [
  {
    section: "dealsAndMovements",
    criteria: [
      {
        id: "dm-corporate-action",
        text: "Include if a corporate action is reported.",
        qualifying: false,
      },
      {
        id: "dm-parties-named",
        text: "Include if the parties are named.",
        qualifying: false,
      },
      {
        id: "dm-market-link",
        text: "Include if the acting party operates in the issuer's market.",
        qualifying: false,
      },
      {
        id: "dm-terms-stated",
        text: "Include if terms are stated.",
        qualifying: false,
      },
      {
        id: "dm-confirmed",
        text: "Include if the action is confirmed.",
        qualifying: false,
      },
    ],
  },
];

const issuerCapIds = issuerCapCriteria.flatMap((rule) =>
  rule.criteria.map((criterion) => criterion.id),
);

const evaluateIssuerCap = (matchedIds: string[]): CriterionEvaluation[] =>
  issuerCapIds.map((id) => ({
    id,
    matched: matchedIds.includes(id),
    note: matchedIds.includes(id) ? "evidence present" : "absent",
  }));

describe("scoreFromEvaluations issuer-relevance cap", () => {
  it("caps the fit score when the winning section's issuer-relevance rule is unmatched", () => {
    const result = scoreFromEvaluations(
      evaluateIssuerCap([
        "dm-corporate-action",
        "dm-parties-named",
        "dm-terms-stated",
      ]),
      issuerCapCriteria,
    );

    expect(result.section).toBe("dealsAndMovements");
    expect(result.score).toBe(0.4);
    expect(result.scoreBreakdown.matched).toBe(3);
    expect(result.reason).toContain("dm-market-link unmatched");
  });

  it("keeps the full score when the issuer-relevance rule is matched", () => {
    const result = scoreFromEvaluations(
      evaluateIssuerCap([
        "dm-corporate-action",
        "dm-parties-named",
        "dm-market-link",
        "dm-terms-stated",
      ]),
      issuerCapCriteria,
    );

    expect(result.section).toBe("dealsAndMovements");
    expect(result.score).toBe(0.8);
    expect(result.reason).not.toContain("capped");
  });

  it("does not raise a score already below the cap", () => {
    const result = scoreFromEvaluations(
      evaluateIssuerCap(["dm-corporate-action"]),
      issuerCapCriteria,
    );

    expect(result.score).toBe(0.2);
  });

  it("no longer caps competitiveLandscape when the issuer is absent from a peer story", () => {
    const competitiveLandscapeCriteria: AcceptanceCriteriaRule[] = [
      {
        section: "competitiveLandscape",
        criteria: [
          {
            id: "cl-peer-named",
            text: "Include if a peer is named.",
            qualifying: true,
          },
          {
            id: "cl-peer-action",
            text: "Include if the peer acted.",
            qualifying: true,
          },
          {
            id: "cl-market-overlap",
            text: "Include if the markets overlap.",
            qualifying: true,
          },
          {
            id: "cl-relative-dynamic",
            text: "Include if standing shifted.",
            qualifying: false,
          },
          {
            id: "cl-issuer-side",
            text: "Include if the issuer is on one side.",
            qualifying: false,
          },
        ],
      },
    ];
    const evaluations: CriterionEvaluation[] = [
      { id: "cl-peer-named", matched: true, note: "names the peer" },
      { id: "cl-peer-action", matched: true, note: "reports earnings" },
      { id: "cl-market-overlap", matched: true, note: "same nickel market" },
      { id: "cl-relative-dynamic", matched: true, note: "share shifted" },
      { id: "cl-issuer-side", matched: false, note: "issuer not named" },
    ];
    const result = scoreFromEvaluations(
      evaluations,
      competitiveLandscapeCriteria,
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.score).toBe(0.8);
    expect(result.reason).not.toContain("capped");
  });

  it("does not cap a section whose rules carry no issuer-relevance id", () => {
    const result = scoreFromEvaluations(
      evaluate(["cl1", "cl2", "cl3"]),
      criteria,
    );

    expect(result.section).toBe("competitiveLandscape");
    expect(result.score).toBeCloseTo(0.6);
    expect(result.reason).not.toContain("capped");
  });
});

describe("criteriaHash", () => {
  it("is stable for the same criteria and changes when text changes", () => {
    const edited: AcceptanceCriteriaRule[] = [
      {
        section: "industryPulse",
        criteria: [
          { id: "ip1", text: "Include if macro (edited).", qualifying: false },
        ],
      },
    ];

    expect(criteriaHash(criteria)).toBe(criteriaHash(criteria));
    expect(criteriaHash(criteria)).not.toBe(criteriaHash(edited));
  });
});

describe("sectionsClosedToSource", () => {
  it("closes both issuer sections when the article never names the issuer", () => {
    const closed = sectionsClosedToSource({
      url: "https://news.example.co.id/news/grup-contoh-kkb-national-expo",
      requireIssuerRelevance: true,
      issuerNamedInArticle: false,
    });

    expect([...closed]).toStrictEqual(["issuerPerformance", "issuerNews"]);
  });

  it("leaves the issuer sections open when the article names the issuer", () => {
    const closed = sectionsClosedToSource({
      url: "https://news.example.co.id/news/bank-contoh-dua-q2",
      requireIssuerRelevance: true,
      issuerNamedInArticle: true,
    });

    expect([...closed]).toStrictEqual([]);
  });

  it("stays inert when no issuer context was supplied", () => {
    const closed = sectionsClosedToSource({
      url: "https://news.example.co.id/news/grup-contoh-kkb-national-expo",
      requireIssuerRelevance: false,
      issuerNamedInArticle: false,
    });

    expect([...closed]).toStrictEqual([]);
  });

  it("still closes Issuer Performance to a reader-contributed host that names the issuer", () => {
    const closed = sectionsClosedToSource({
      url: "https://www.readers.id/laba-bersih-naik",
      requireIssuerRelevance: true,
      issuerNamedInArticle: true,
    });

    expect([...closed]).toStrictEqual(["issuerPerformance"]);
  });

  it("closes only Issuer Performance to a reader-contributed host without issuer context", () => {
    const closed = sectionsClosedToSource({
      url: "https://www.readers.id/laba-bersih-naik",
      requireIssuerRelevance: false,
      issuerNamedInArticle: false,
    });

    expect([...closed]).toStrictEqual(["issuerPerformance"]);
  });

  it("lists Issuer Performance once when both rules close it", () => {
    const closed = sectionsClosedToSource({
      url: "https://www.readers.id/laba-bersih-naik",
      requireIssuerRelevance: true,
      issuerNamedInArticle: false,
    });

    expect([...closed]).toStrictEqual(["issuerPerformance", "issuerNews"]);
  });
});

describe("issuerPerformance section", () => {
  const seeded = () => articleAnalysisConfigSchema.parse({}).acceptanceCriteria;

  it("gates on the issuer being the subject and on a reported result", () => {
    const qualifyingIds = flattenAcceptanceCriteria(seeded())
      .filter(
        (criterion) =>
          criterion.section === "issuerPerformance" && criterion.qualifying,
      )
      .map((criterion) => criterion.id);

    expect(qualifyingIds).toEqual(["pf-issuer-subject", "pf-reported-result"]);
  });

  it("stays uncapped, since winning it already asserts issuer relevance", () => {
    const issuerPerformanceIds = flattenAcceptanceCriteria(seeded())
      .filter((criterion) => criterion.section === "issuerPerformance")
      .map((criterion) => criterion.id);

    for (const ruleId of issuerPerformanceIds) {
      expect(ISSUER_RELEVANCE_RULE_IDS.has(ruleId)).toBe(false);
    }
  });

  it("outranks every other section when an issuer earnings article qualifies for both", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const evaluations: CriterionEvaluation[] = flattenAcceptanceCriteria(
      config.acceptanceCriteria,
    ).map((criterion) => ({
      id: criterion.id,
      matched:
        criterion.section === "issuerPerformance" ||
        criterion.section === "dealsAndMovements",
      note: "n",
    }));

    const result = scoreFromEvaluations(
      evaluations,
      config.acceptanceCriteria,
      {
        subject: subjectOf("issuer"),
        issuerNamedInArticle: true,
      },
    );

    expect(result.section).toBe("issuerPerformance");
  });

  it("accepts an issuer earnings article that qualifies for no other section", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const evaluations: CriterionEvaluation[] = flattenAcceptanceCriteria(
      config.acceptanceCriteria,
    ).map((criterion) => ({
      id: criterion.id,
      matched: criterion.section === "issuerPerformance",
      note: "n",
    }));

    const result = scoreFromEvaluations(
      evaluations,
      config.acceptanceCriteria,
      {
        subject: subjectOf("issuer"),
        issuerNamedInArticle: true,
      },
    );

    expect(result.section).toBe("issuerPerformance");
    expect(result.reason).not.toContain("No section met its qualifying rules");
  });

  it("is closed to a competitor story even when every issuerPerformance rule matched", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const evaluations: CriterionEvaluation[] = flattenAcceptanceCriteria(
      config.acceptanceCriteria,
    ).map((criterion) => ({
      id: criterion.id,
      matched:
        criterion.section === "issuerPerformance" ||
        criterion.section === "competitiveLandscape",
      note: "n",
    }));

    const result = scoreFromEvaluations(
      evaluations,
      config.acceptanceCriteria,
      {
        subject: subjectOf("competitor"),
        issuerNamedInArticle: true,
      },
    );

    expect(result.section).toBe("competitiveLandscape");
  });
});
