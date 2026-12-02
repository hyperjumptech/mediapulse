/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";

import { generateQueryCandidates } from "./generate-candidates";

const ai = {
  apiKey: "sk",
  model: "test-model",
  baseUrl: "https://gateway.example.com/v1",
};

const baseInput = {
  ticker: {
    symbol: "ZZAA",
    name: "PT MerekSatu Kopi Indonesia Tbk",
    aliases: ["MerekSatu Coffee"],
  },
  classification: { sector: "Barang Konsumen Primer", industry: "Minuman" },
  market: { homeMarket: "Indonesia", anchors: ["Indonesia", "Bursa Contoh"] },
  contractBrief: "Track ZZAA and the Indonesian beverage industry.",
  competitors: [{ name: "Kopi MerekDua", aliases: ["MerekDua"] }],
  regulators: [{ name: "OKC", aliases: [] }],
  companyOverview:
    "Indonesian grab-and-go coffee chain listed on the Bursa Contoh.",
  businessOperation:
    "Sells brewed coffee through outlets and delivery apps in major cities.",
  languages: ["id", "en"] as const,
  currentDate: "2026-07-08",
  queriesPerIntent: 5,
  ai,
};

const okResult = (
  candidates: { intent: string; language: string; text: string }[],
) => ({
  object: candidates,
  usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 },
});

describe("generateQueryCandidates", () => {
  it("decodes the compact schema to the Candidate shape and threads usage", async () => {
    // Setup
    const onUsage = vi.fn();
    const generate = vi.fn().mockResolvedValue(
      okResult([
        {
          intent: "dealsAndMovements",
          language: "id",
          text: "saham ZZAA dividen tunai",
        },
        {
          intent: "competitiveLandscape",
          language: "id",
          text: "Kopi MerekDua ekspansi gerai",
        },
        {
          intent: "industryPulse",
          language: "id",
          text: "suku bunga BSC dampak konsumsi ritel",
        },
      ]),
    );

    // Act
    const result = await generateQueryCandidates({
      ...baseInput,
      generate,
      onUsage,
    });

    // Assert
    expect(result).toEqual([
      {
        text: "saham ZZAA dividen tunai",
        intent: "dealsAndMovements",
        language: "id",
      },
      {
        text: "Kopi MerekDua ekspansi gerai",
        intent: "competitiveLandscape",
        language: "id",
      },
      {
        text: "suku bunga BSC dampak konsumsi ritel",
        intent: "industryPulse",
        language: "id",
      },
    ]);
    expect(onUsage).toHaveBeenCalledWith({
      promptTokens: 20,
      completionTokens: 10,
      totalTokens: 30,
      reasoningTokens: 0,
    });
  });

  it("drops candidates whose intent is not a known intent", async () => {
    // Setup
    const generate = vi.fn().mockResolvedValue(
      okResult([
        {
          intent: "competitiveLandscape",
          language: "id",
          text: "Kopi MerekDua",
        },
        {
          intent: "breaking",
          language: "id",
          text: "retired intent name",
        },
        {
          intent: "notAnIntent",
          language: "id",
          text: "never was an intent",
        },
      ]),
    );

    // Act
    const result = await generateQueryCandidates({ ...baseInput, generate });

    // Assert
    expect(result).toEqual([
      { text: "Kopi MerekDua", intent: "competitiveLandscape", language: "id" },
    ]);
  });

  it("puts the contract brief and disambiguation guidance in the system prompt", async () => {
    // Setup
    const generate = vi
      .fn()
      .mockResolvedValue(
        okResult([{ intent: "disruptorsOrTech", language: "en", text: "x" }]),
      );

    // Act
    await generateQueryCandidates({ ...baseInput, generate });

    // Assert
    const call = generate.mock.calls[0]?.[0];
    expect(call.output).toBe("array");
    expect(call.system).toContain("<product_contract>");
    expect(call.system).toContain(
      "Track ZZAA and the Indonesian beverage industry.",
    );
    expect(call.system).toContain("Use the actual company");
    expect(call.system).toContain("Bank Rakyat Indonesia (BBRI)");
    expect(call.system).toContain("The disambiguation rule");
    expect(call.maxRetries).toBeGreaterThan(0);
  });

  it("anchors the system prompt to the current date, home market, and no-trailing-punctuation", async () => {
    // Setup
    const generate = vi
      .fn()
      .mockResolvedValue(
        okResult([{ intent: "disruptorsOrTech", language: "en", text: "x" }]),
      );

    // Act
    await generateQueryCandidates({ ...baseInput, generate });

    // Assert
    const call = generate.mock.calls[0]?.[0];
    expect(call.system).toContain("Today's date is 2026-07-08.");
    expect(call.system).toContain("Indonesia stock market");
    expect(call.system).toContain("no trailing punctuation");
    expect(call.system).toContain("Do not append an explicit year");
  });

  it("includes the brand alias and the curated profile prose in the user prompt", async () => {
    // Setup
    const generate = vi
      .fn()
      .mockResolvedValue(
        okResult([{ intent: "disruptorsOrTech", language: "en", text: "x" }]),
      );

    // Act
    await generateQueryCandidates({ ...baseInput, generate });

    // Assert
    const prompt = generate.mock.calls[0]?.[0].prompt;
    expect(prompt).toContain("also known as MerekSatu Coffee");
    expect(prompt).toContain(
      "Overview: Indonesian grab-and-go coffee chain listed on the Bursa Contoh.",
    );
    expect(prompt).toContain(
      "Business operation: Sells brewed coffee through outlets and delivery apps in major cities.",
    );
    expect(prompt).toContain("Kopi MerekDua (aka MerekDua)");
  });

  it("strips trailing commas, semicolons, and periods but keeps question marks", async () => {
    // Setup
    const generate = vi.fn().mockResolvedValue(
      okResult([
        {
          intent: "industryPulse",
          language: "id",
          text: "Perkembangan ekonomi Indonesia,",
        },
        {
          intent: "dealsAndMovements",
          language: "id",
          text: "saham ZZAA Bursa Contoh.",
        },
        {
          intent: "competitiveLandscape",
          language: "id",
          text: "berita kopi merekdua;",
        },
        {
          intent: "regulatoryPolicyWatch",
          language: "id",
          text: "apa itu RUPS ZZAA?",
        },
      ]),
    );

    // Act
    const result = await generateQueryCandidates({ ...baseInput, generate });

    // Assert
    expect(result.map((candidate) => candidate.text)).toEqual([
      "Perkembangan ekonomi Indonesia",
      "saham ZZAA Bursa Contoh",
      "berita kopi merekdua",
      "apa itu RUPS ZZAA?",
    ]);
  });

  it("includes the recent-signals block only when reconSignals are provided", async () => {
    // Setup
    const generate = vi
      .fn()
      .mockResolvedValue(
        okResult([{ intent: "disruptorsOrTech", language: "en", text: "x" }]),
      );

    // Act
    await generateQueryCandidates({ ...baseInput, generate });
    const withoutSignals = generate.mock.calls[0]?.[0].prompt;

    generate.mockClear();
    await generateQueryCandidates({
      ...baseInput,
      generate,
      reconSignals: ["Kopi MerekDua raises Series C", "Arabica prices spike"],
    });
    const withSignals = generate.mock.calls[0]?.[0].prompt;

    // Assert
    expect(withoutSignals).not.toContain("Recent signals");
    expect(withSignals).toContain("Recent signals");
    expect(withSignals).toContain("- Kopi MerekDua raises Series C");
  });

  it("includes excludeQueries steering text only when provided", async () => {
    // Setup
    const generate = vi
      .fn()
      .mockResolvedValue(
        okResult([{ intent: "disruptorsOrTech", language: "en", text: "x" }]),
      );

    // Act
    await generateQueryCandidates({ ...baseInput, generate });
    const withoutExclude = generate.mock.calls[0]?.[0].prompt;

    generate.mockClear();
    await generateQueryCandidates({
      ...baseInput,
      generate,
      excludeQueries: ["ZZAA", "zzaa news"],
    });
    const withExclude = generate.mock.calls[0]?.[0].prompt;

    // Assert
    expect(withoutExclude).not.toContain("zero results");
    expect(withExclude).toContain("zero results");
    expect(withExclude).toContain("- ZZAA");
    expect(withExclude).toContain("- zzaa news");
  });

  it("salvages valid candidates from the raw output when strict validation throws", async () => {
    // Setup
    const error = Object.assign(new Error("schema mismatch"), {
      name: "AI_NoObjectGeneratedError",
      text: JSON.stringify({
        elements: [
          {
            intent: "dealsAndMovements",
            language: "id",
            reasoning: "a reasoning string the model wrongly wrote here",
            text: "saham ZZAA laporan keuangan",
          },
          {
            intent: "competitiveLandscape",
            language: "id",
            reasoning: null,
            text: "Kopi MerekDua ekspansi gerai",
          },
          {
            intent: "notAnIntent",
            language: "id",
            text: "unknown intent, dropped",
          },
        ],
      }),
    });
    const generate = vi.fn().mockRejectedValue(error);
    const warn = vi.fn();

    // Act
    const result = await generateQueryCandidates({
      ...baseInput,
      generate,
      logger: { warn },
    });

    // Assert
    expect(result).toEqual([
      {
        text: "saham ZZAA laporan keuangan",
        intent: "dealsAndMovements",
        language: "id",
      },
      {
        text: "Kopi MerekDua ekspansi gerai",
        intent: "competitiveLandscape",
        language: "id",
      },
    ]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ salvaged: 2 }),
      expect.stringContaining("salvaged"),
    );
  });

  it("returns an empty array and logs a warning when the LLM call throws", async () => {
    // Setup
    const warn = vi.fn();
    const generate = vi.fn().mockRejectedValue(new Error("boom"));

    // Act
    const result = await generateQueryCandidates({
      ...baseInput,
      generate,
      logger: { warn },
    });

    // Assert
    expect(result).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ tickerSymbol: "ZZAA" }),
      expect.stringContaining("returning no candidates"),
    );
  });
});
