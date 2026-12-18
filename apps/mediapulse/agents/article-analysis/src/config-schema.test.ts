import {
  NEWSLETTER_SECTION_IDS,
  type AnalysisTickerContext,
} from "@workspace/agent-data-api-contract";
import { describe, expect, it } from "vitest";

import {
  ACCEPTANCE_CRITERIA_PLACEHOLDERS,
  articleAnalysisConfigSchema,
  flattenAcceptanceCriteria,
  substituteTickerPlaceholders,
} from "./config-schema.js";

const sampleTicker: AnalysisTickerContext = {
  symbol: "ZZAA",
  name: "PT MerekSatu Kopi Indonesia Tbk",
  sector: "Barang Konsumen Primer",
  industry: "Minuman",
  subIndustry: "Minuman Ringan",
  businessActivity: "Bisnis Kedai Kopi",
  aliases: ["MerekSatu Coffee"],
  competitors: [
    { name: "Kopi MerekDua", aliases: ["MerekDua Brands"] },
    { name: "MerekTiga Coffee", aliases: [] },
  ],
  regulators: [{ name: "OKC", aliases: ["Otoritas Contoh"] }],
};

describe("articleAnalysisConfigSchema", () => {
  it("applies acceptance credential defaults", () => {
    const config = articleAnalysisConfigSchema.parse({});

    expect(config.acceptance).toEqual({
      model: "{{ARTICLE_ANALYSIS_MODEL}}",
      apiKey: "{{AI_API_KEY}}",
      baseUrl: "{{AI_BASE_URL}}",
      relevanceModel: "openrouter/openai/gpt-6-luna",
    });
  });

  it("seeds one rule per canonical section", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const seededSections = config.acceptanceCriteria.map(
      (rule) => rule.section,
    );

    expect(seededSections).toEqual([...NEWSLETTER_SECTION_IDS]);
  });

  it("seeds at least four inclusion rules per section", () => {
    const config = articleAnalysisConfigSchema.parse({});

    for (const rule of config.acceptanceCriteria) {
      expect(rule.criteria.length).toBeGreaterThanOrEqual(4);
    }
  });

  it("seeds no rule that a section's own source material cannot satisfy", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const ids = flattenAcceptanceCriteria(config.acceptanceCriteria).map(
      (criterion) => criterion.id,
    );

    expect(ids).not.toContain("pf-segment-detail");
  });

  it("seeds globally unique, non-empty criterion ids", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const ids = flattenAcceptanceCriteria(config.acceptanceCriteria).map(
      (criterion) => criterion.id,
    );

    expect(ids.every((id) => id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("keeps operator-provided acceptanceCriteria overrides", () => {
    const config = articleAnalysisConfigSchema.parse({
      acceptanceCriteria: [
        {
          section: "competitiveLandscape",
          criteria: [
            {
              id: "cl-custom",
              text: "Include if a rival launches a product.",
              qualifying: false,
            },
          ],
        },
      ],
    });

    expect(config.acceptanceCriteria).toEqual([
      {
        section: "competitiveLandscape",
        criteria: [
          {
            id: "cl-custom",
            text: "Include if a rival launches a product.",
            qualifying: false,
          },
        ],
      },
    ]);
  });

  it("marks a gate of at least two qualifying rules in every seeded section", () => {
    const config = articleAnalysisConfigSchema.parse({});

    for (const rule of config.acceptanceCriteria) {
      const gate = rule.criteria.filter((criterion) => criterion.qualifying);

      expect(gate.length).toBeGreaterThanOrEqual(2);
      expect(gate.length).toBeLessThan(rule.criteria.length);
    }
  });

  it("seeds issuerNews with a gate that excludes reported results", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const issuerNews = config.acceptanceCriteria.find(
      (rule) => rule.section === "issuerNews",
    );

    expect(issuerNews).toBeDefined();
    const gate = (issuerNews?.criteria ?? [])
      .filter((criterion) => criterion.qualifying)
      .map((criterion) => criterion.id);

    expect(gate).toEqual(["in-issuer-subject", "in-material-development"]);
    const materialDevelopment = issuerNews?.criteria.find(
      (criterion) => criterion.id === "in-material-development",
    );

    expect(materialDevelopment?.text).toContain("belongs to issuerPerformance");
  });

  it("never counts a stock-market move as issuer news", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const issuerNews = config.acceptanceCriteria.find(
      (rule) => rule.section === "issuerNews",
    );
    const materialDevelopment = issuerNews?.criteria.find(
      (criterion) => criterion.id === "in-material-development",
    );
    const consequence = issuerNews?.criteria.find(
      (criterion) => criterion.id === "in-consequence-stated",
    );

    expect(materialDevelopment?.text).toContain(
      "A move in its share price, its trading volume, its index membership",
    );
    expect(materialDevelopment?.text).toContain("is not a development");
    expect(consequence?.text).not.toContain("an effect on its shares");
  });

  it("does not let a regulator's identity alone place a rule in the issuer's market", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const marketScope = config.acceptanceCriteria
      .find((rule) => rule.section === "regulatoryPolicyWatch")
      ?.criteria.find((criterion) => criterion.id === "rp-market-scope");

    expect(marketScope).toBeDefined();
    expect(marketScope?.qualifying).toBe(true);
    expect(marketScope?.text).not.toContain(
      "or is taken by a body with authority over that market",
    );
    expect(marketScope?.text).toContain("does not settle it on its own");
    expect(marketScope?.text).toContain(
      "another industry the same authority happens to oversee",
    );
  });

  it("rejects a section rule with no criteria", () => {
    expect(() =>
      articleAnalysisConfigSchema.parse({
        acceptanceCriteria: [{ section: "quickHits", criteria: [] }],
      }),
    ).toThrow();
  });

  it("rejects unknown top-level keys", () => {
    expect(() =>
      articleAnalysisConfigSchema.parse({ scoring: { weight: 1 } }),
    ).toThrow();
  });

  it("rejects unknown section ids in acceptanceCriteria", () => {
    expect(() =>
      articleAnalysisConfigSchema.parse({
        acceptanceCriteria: [
          {
            section: "notASection",
            criteria: [{ id: "x", text: "y", qualifying: false }],
          },
        ],
      }),
    ).toThrow();
  });
});

describe("substituteTickerPlaceholders", () => {
  it("substitutes every placeholder from a fully populated ticker", () => {
    const resolved = substituteTickerPlaceholders(
      "{{TICKER}} ({{TICKER_NAME}}) in {{INDUSTRY}}/{{SUB_INDUSTRY}} under {{SECTOR}}, doing {{BUSINESS_ACTIVITY}}",
      sampleTicker,
    );

    expect(resolved).toBe(
      "ZZAA (PT MerekSatu Kopi Indonesia Tbk) in Minuman/Minuman Ringan under Barang Konsumen Primer, doing Bisnis Kedai Kopi",
    );
  });

  it("falls back to a generic phrase for a null field", () => {
    const resolved = substituteTickerPlaceholders(
      "specific to {{INDUSTRY}}, not the broad {{SECTOR}} sector",
      { ...sampleTicker, industry: null, sector: null },
    );

    expect(resolved).toBe(
      "specific to the issuer's industry, not the broad overall sector",
    );
  });

  it("falls back for every placeholder when the ticker context is null", () => {
    const resolved = substituteTickerPlaceholders(
      "{{TICKER}} in {{INDUSTRY}} ({{SUB_INDUSTRY}})",
      null,
    );

    expect(resolved).toBe(
      "the issuer in the issuer's industry (the issuer's product market)",
    );
  });

  it("substitutes repeated occurrences of the same placeholder", () => {
    const resolved = substituteTickerPlaceholders(
      "{{TICKER}} and {{TICKER}} again",
      sampleTicker,
    );

    expect(resolved).toBe("ZZAA and ZZAA again");
  });

  it("maps every placeholder field to a real ticker-context key", () => {
    const tickerKeys = new Set(Object.keys(sampleTicker));

    for (const placeholder of ACCEPTANCE_CRITERIA_PLACEHOLDERS) {
      expect(tickerKeys.has(placeholder.field)).toBe(true);
    }
  });

  it("renders aliases as a plain list", () => {
    const resolved = substituteTickerPlaceholders(
      "brands: {{ALIASES}}",
      sampleTicker,
    );

    expect(resolved).toBe("brands: MerekSatu Coffee");
  });

  it("renders competitors with the spellings they appear under", () => {
    const resolved = substituteTickerPlaceholders(
      "peers: {{COMPETITORS}}",
      sampleTicker,
    );

    expect(resolved).toBe(
      "peers: Kopi MerekDua (MerekDua Brands), MerekTiga Coffee",
    );
  });

  it("falls back when the profile carries no aliases or competitors", () => {
    const resolved = substituteTickerPlaceholders(
      "brands: {{ALIASES}}; peers: {{COMPETITORS}}",
      { ...sampleTicker, aliases: [], competitors: [] },
    );

    expect(resolved).toBe(
      "brands: no other known trading names; peers: no named peers on file",
    );
  });

  it("falls back for the list placeholders when the ticker context is null", () => {
    const resolved = substituteTickerPlaceholders(
      "brands: {{ALIASES}}; peers: {{COMPETITORS}}",
      null,
    );

    expect(resolved).toBe(
      "brands: no other known trading names; peers: no named peers on file",
    );
  });
});

describe("acceptanceCriteria default placeholders", () => {
  it("uses only declared placeholder tokens in the seeded rule text", () => {
    const config = articleAnalysisConfigSchema.parse({});
    const declaredTokens = new Set<string>(
      ACCEPTANCE_CRITERIA_PLACEHOLDERS.map((placeholder) => placeholder.token),
    );
    const usedTokens = flattenAcceptanceCriteria(
      config.acceptanceCriteria,
    ).flatMap((criterion) => criterion.text.match(/\{\{[^}]+\}\}/g) ?? []);

    for (const token of usedTokens) {
      expect(declaredTokens.has(token)).toBe(true);
    }
  });
});

describe("flattenAcceptanceCriteria", () => {
  it("tags every criterion with its section, in config order", () => {
    const flat = flattenAcceptanceCriteria([
      {
        section: "industryPulse",
        criteria: [
          { id: "ip1", text: "a", qualifying: false },
          { id: "ip2", text: "b", qualifying: false },
        ],
      },
      {
        section: "quickHits",
        criteria: [{ id: "qh1", text: "c", qualifying: false }],
      },
    ]);

    expect(flat).toEqual([
      { id: "ip1", section: "industryPulse", text: "a", qualifying: false },
      { id: "ip2", section: "industryPulse", text: "b", qualifying: false },
      { id: "qh1", section: "quickHits", text: "c", qualifying: false },
    ]);
  });
});
