/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ContentGenerationConfigSchema,
  type ContentGenerationConfig,
} from "./config-schema.js";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const contentGenerationGet = vi.fn();
const contentGenerationCreate = vi.fn();
const contentGenerationNewslettersLatestGet = vi.fn();
const contentGenerationBulletsRecentGet = vi.fn();
const contentGenerationRunsCreate = vi.fn();
const contentGenerationFetchedContentCreate = vi.fn();
const contentGenerationFetchEventsCreate = vi.fn();
const contentGenerationCitationsCreate = vi.fn();
const dataCollectionDeadUrlsLookupCreate = vi.fn();
const dataCollectionDeadUrlsRecordCreate = vi.fn();
const newsletterTranslationCreate = vi.fn();
const tickerGet = vi.fn();

vi.mock("@workspace/agent-data-api-client", () => ({
  createAgentDataApiClient: vi.fn(() => ({
    ticker: {
      get: tickerGet,
    },
    contentGeneration: {
      get: contentGenerationGet,
      create: contentGenerationCreate,
    },
    contentGenerationNewslettersLatest: {
      get: contentGenerationNewslettersLatestGet,
    },
    contentGenerationBulletsRecent: {
      get: contentGenerationBulletsRecentGet,
    },
    contentGenerationRuns: {
      create: contentGenerationRunsCreate,
    },
    contentGenerationFetchedContent: {
      create: contentGenerationFetchedContentCreate,
    },
    contentGenerationFetchEvents: {
      create: contentGenerationFetchEventsCreate,
    },
    contentGenerationCitations: {
      create: contentGenerationCitationsCreate,
    },
    dataCollectionDeadUrlsLookup: {
      create: dataCollectionDeadUrlsLookupCreate,
    },
    dataCollectionDeadUrlsRecord: {
      create: dataCollectionDeadUrlsRecordCreate,
    },
    newsletterTranslation: {
      create: newsletterTranslationCreate,
    },
  })),
}));

vi.mock("@mediapulse/env/agents-content-generation", () => ({
  env: {
    AGENT_DATA_API_URL: "http://localhost:8081",
    AGENT_AUTH_API_URL: "http://localhost:8080",
    PORT: 4002,
  },
}));

vi.mock("@workspace/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

// Must be imported after vi.mock setup
import { run } from "./run.js";
import * as LlmGenerate from "./llm-generate-newsletter.js";
import * as FreshnessWindow from "./freshness-window.js";
import * as TranslateNewsletter from "@mediapulse/newsletter-translation";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const TEST_TICKER_ID = "00000000-0000-4000-8000-000000000001" as const;

const baseConfig: ContentGenerationConfig = ContentGenerationConfigSchema.parse(
  {
    model: { apiKey: "sk-test", model: "gpt-4o" },
  },
);

function makeContext(overrides?: {
  input?: { tickerId: string; force?: boolean };
  config?: Partial<ContentGenerationConfig>;
  token?: string;
}) {
  return {
    input: overrides?.input ?? { tickerId: TEST_TICKER_ID },
    config: { ...baseConfig, ...overrides?.config },
    token: overrides?.token ?? "Bearer test",
  };
}

const testSources = [
  {
    dataSourceId: "10000000-0000-4000-8000-000000000001",
    url: "https://example.com/a",
    title: "Story A",
    description: "Story A snippet.",
    content: "Content for story A.",
    tickerId: TEST_TICKER_ID,
    section: "quickHits",
    sectionScore: 0.9,
  },
  {
    dataSourceId: "10000000-0000-4000-8000-000000000002",
    url: "https://example.com/b",
    title: "Story B",
    description: "Story B snippet.",
    content: "Content for story B.",
    tickerId: TEST_TICKER_ID,
    section: "industryPulse",
    sectionScore: 0.8,
  },
];

function makeGetResponse(
  overrides?: Partial<{
    dataSources: unknown;
    tickerSymbol: string;
    tickerName: string;
    competitors: unknown[];
    issuerAliases: string[];
    subscriberLanguages: string[];
  }>,
) {
  return {
    dataSources: testSources,
    tickerSymbol: "ZZAA",
    tickerName: "PT Contoh Satu Tbk",
    competitors: [],
    issuerAliases: [],
    subscriberLanguages: [],
    ...overrides,
  };
}

const generatedNewsletter: LlmGenerate.GeneratedContentWithProvenance = {
  subject: "ZZAA Pulse: Daily Briefing",
  content: JSON.stringify({
    version: 1,
    sections: [
      {
        key: "industry-pulse",
        articles: [
          {
            title: "Markets rise",
            url: "https://example.com/a",
            points: ["Markets rose."],
          },
        ],
      },
      {
        key: "competitive-landscape",
        articles: [
          {
            title: "Peer expands",
            url: "https://example.com/b",
            points: ["A peer opened a branch."],
          },
        ],
      },
    ],
  }),
  promptTokens: 100,
  completionTokens: 50,
  totalTokens: 150,
  systemPrompt: "You are an industry intelligence editor.",
  resolvedUserPrompt:
    "Create a newsletter from these data sources.\n\nArticle 1: Story A\nContent for story A.",
  articlesSkippedSummaryFailed: 0,
  sectionFillSnapshot: {
    bySection: {
      industryPulse: { citedBullets: 1 },
      issuerPerformance: { citedBullets: 1 },
      issuerNews: { citedBullets: 0 },
      competitiveLandscape: { citedBullets: 2 },
      dealsAndMovements: { citedBullets: 1 },
      regulatoryPolicyWatch: { citedBullets: 1 },
      disruptorsOrTech: { citedBullets: 1 },
      quickHits: { citedBullets: 5 },
    },
    sectionsRemoved: [],
  },
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("run", () => {
  beforeEach(() => {
    tickerGet.mockReset();
    tickerGet.mockResolvedValue({
      symbol: "ZZAA",
      name: "PT Contoh Satu Tbk",
      aliases: [],
    });
    contentGenerationGet.mockReset();
    contentGenerationCreate.mockReset();
    contentGenerationNewslettersLatestGet.mockReset();
    contentGenerationBulletsRecentGet.mockReset();
    contentGenerationBulletsRecentGet.mockResolvedValue({ items: [] });
    contentGenerationRunsCreate.mockReset();
    contentGenerationFetchEventsCreate.mockReset();
    contentGenerationCitationsCreate.mockReset();
    newsletterTranslationCreate.mockReset();
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Happy path
  // -------------------------------------------------------------------------

  it("returns success when sources exist and LLM and persist succeed", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
      generatedNewsletter,
    );

    const result = await run(makeContext());

    expect(result.success).toBe(true);
    expect(contentGenerationGet).toHaveBeenCalledTimes(1);
    expect(LlmGenerate.generateNewsletterWithLlm).toHaveBeenCalledTimes(1);
    expect(contentGenerationCreate).toHaveBeenCalledTimes(1);
  });

  it("stores a disposition for every candidate article", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockImplementation(
      async (sources, _config, context) => {
        context.dispositions?.record(sources[0]!, "rendered");

        return generatedNewsletter;
      },
    );

    await run(makeContext());

    expect(contentGenerationRunsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        details: expect.objectContaining({
          articleDispositions: [
            {
              dataSourceId: "10000000-0000-4000-8000-000000000001",
              section: "quickHits",
              stage: "candidate",
              body: "stored",
            },
            {
              dataSourceId: "10000000-0000-4000-8000-000000000002",
              section: "industryPulse",
              stage: "rendered",
              body: "stored",
            },
          ],
        }),
      }),
    );
  });

  it("posts newsletter citations for the persisted newsletter id", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    contentGenerationCitationsCreate.mockResolvedValue({ recordedCount: 1 });
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue({
      ...generatedNewsletter,
      newsletterCitations: [
        {
          dataSourceId: "10000000-0000-4000-8000-000000000001",
          sectionKey: "quickHits",
        },
      ],
    });

    const result = await run(makeContext());

    expect(result.success).toBe(true);
    expect(contentGenerationCitationsCreate).toHaveBeenCalledWith({
      newsletterId: "nl-1",
      citations: [
        {
          dataSourceId: "10000000-0000-4000-8000-000000000001",
          sectionKey: "quickHits",
        },
      ],
    });
  });

  it("still succeeds when recording citations fails", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    contentGenerationCitationsCreate.mockRejectedValue(new Error("boom"));
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue({
      ...generatedNewsletter,
      newsletterCitations: [
        {
          dataSourceId: "10000000-0000-4000-8000-000000000001",
          sectionKey: "quickHits",
        },
      ],
    });

    const result = await run(makeContext());

    expect(result.success).toBe(true);
  });

  it("fetches recent bullets over the configured window and passes them to generation", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationBulletsRecentGet.mockResolvedValue({
      items: [
        {
          newsletterId: "nl-0",
          sectionKey: "quickHits",
          bulletText: "Prior point",
          createdAt: "2026-04-20T12:00:00.000Z",
        },
      ],
    });
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    const generateSpy = vi
      .spyOn(LlmGenerate, "generateNewsletterWithLlm")
      .mockResolvedValue(generatedNewsletter);

    await run(makeContext());

    expect(contentGenerationBulletsRecentGet).toHaveBeenCalledWith({
      tickerId: TEST_TICKER_ID,
      days: 14,
    });
    expect(generateSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({
        recentBullets: [{ sectionKey: "quickHits", bulletText: "Prior point" }],
      }),
    );
  });

  it("still succeeds and generates when the recent-bullets fetch fails", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationBulletsRecentGet.mockRejectedValue(new Error("boom"));
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    const generateSpy = vi
      .spyOn(LlmGenerate, "generateNewsletterWithLlm")
      .mockResolvedValue(generatedNewsletter);

    const result = await run(makeContext());

    expect(result.success).toBe(true);
    expect(generateSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ recentBullets: [] }),
    );
  });

  // -------------------------------------------------------------------------
  // No sources → skipped outcome
  // -------------------------------------------------------------------------

  it("returns success:true with 'no sources found' message when no sources", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(
      makeGetResponse({ dataSources: [] }),
    );

    const result = await run(makeContext());

    expect(result.success).toBe(true);
    expect(result.message).toContain("No data sources found");
    expect(LlmGenerate.generateNewsletterWithLlm).not.toHaveBeenCalled();
    expect(contentGenerationCreate).not.toHaveBeenCalled();
  });

  it("returns success:true when dataSources is null", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(
      makeGetResponse({ dataSources: null }),
    );

    const result = await run(makeContext());

    expect(result.success).toBe(true);
    expect(result.message).toContain("No data sources found");
  });

  describe("stock-market stories classified before the stock filter", () => {
    const stockSources = [
      {
        dataSourceId: "10000000-0000-4000-8000-000000000003",
        url: "https://example.com/net-sell",
        title:
          "Asing Net Sell Rp 947 M di Akhir Pekan, ZZAH, ZZAE dan ZZAI Topang Indeks Contoh",
        description: "Indeks Contoh ditutup melemah 0,92%.",
        content: "Indeks Contoh ditutup melemah 47,81 poin.",
        tickerId: TEST_TICKER_ID,
        section: "quickHits",
        sectionScore: 0.7,
      },
      {
        dataSourceId: "10000000-0000-4000-8000-000000000004",
        url: "https://example.com/rekomendasi",
        title:
          "Rekomendasi Saham 20 November 2026: ZZAF, ZZAG, ZZAB, ZZAJ, ZZAC, ZZAD",
        description: "Contoh Sekuritas merekomendasikan enam saham.",
        content: "Contoh Sekuritas merekomendasikan enam saham.",
        tickerId: TEST_TICKER_ID,
        section: "issuerNews",
        sectionScore: 0.6,
      },
    ];

    it("never hands a stock-market story to generation", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(
        makeGetResponse({ dataSources: [...testSources, ...stockSources] }),
      );
      contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-stock" });
      const generateSpy = vi
        .spyOn(LlmGenerate, "generateNewsletterWithLlm")
        .mockResolvedValue(generatedNewsletter);

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      const handedToGeneration = JSON.stringify(generateSpy.mock.calls[0]![0]);
      expect(handedToGeneration).toContain("Story A");
      expect(handedToGeneration).not.toContain("Net Sell");
      expect(handedToGeneration).not.toContain("Rekomendasi Saham");
      expect(
        contentGenerationRunsCreate.mock.calls[0]![0].details,
      ).toMatchObject({ stockMarketDropped: 2 });
    });

    it("skips an issue made only of stock-market stories", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(
        makeGetResponse({ dataSources: stockSources }),
      );
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-stock" });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(result.message).toContain("No data sources found");
      expect(LlmGenerate.generateNewsletterWithLlm).not.toHaveBeenCalled();
      expect(contentGenerationCreate).not.toHaveBeenCalled();
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];
      expect(callArg.errorCode).toBe("no_sources");
      expect(callArg.details).toMatchObject({ stockMarketDropped: 2 });
    });
  });

  // -------------------------------------------------------------------------
  // Skip-if-duplicate: newsletter exists in window → skipped
  // -------------------------------------------------------------------------

  it("returns success:true with skipped message when a newsletter already exists for the ticker today", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: true,
      newsletterId: "nl-existing-123",
    });

    const result = await run(makeContext());

    expect(result.success).toBe(true);
    expect(result.message).toContain(
      `Newsletter already generated for ${TEST_TICKER_ID} today (skipped)`,
    );
    expect(contentGenerationGet).not.toHaveBeenCalled();
    expect(LlmGenerate.generateNewsletterWithLlm).not.toHaveBeenCalled();
    expect(contentGenerationCreate).not.toHaveBeenCalled();
  });

  it("proceeds normally when no newsletter exists for the ticker today", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
      generatedNewsletter,
    );

    const result = await run(makeContext());

    expect(result.success).toBe(true);
    expect(contentGenerationGet).toHaveBeenCalledTimes(1);
    expect(LlmGenerate.generateNewsletterWithLlm).toHaveBeenCalledTimes(1);
    expect(contentGenerationCreate).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------------------
  // Duplicate-guard: precheck window uses the configured timezone
  // -------------------------------------------------------------------------

  it("uses the configured timezone from duplicateGuard for the precheck window", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
      generatedNewsletter,
    );

    const computeSpy = vi.spyOn(FreshnessWindow, "computeFreshnessWindow");

    await run(
      makeContext({
        config: { duplicateGuard: { timezone: "America/New_York" } },
      }),
    );

    expect(computeSpy).toHaveBeenCalledWith("America/New_York");
  });

  // -------------------------------------------------------------------------
  // LLM errors → OutcomeCode in message
  // -------------------------------------------------------------------------

  it("returns success:false with openai_non_retryable on auth failure", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    const { APICallError } = await import("ai");
    const authError = new APICallError({
      message: "Unauthorized",
      url: "https://gateway.example.com/v1",
      requestBodyValues: {},
      statusCode: 401,
      isRetryable: false,
    });
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockRejectedValue(
      authError,
    );

    const result = await run(makeContext());

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.message).toContain("openai_non_retryable");
    }
    expect(contentGenerationCreate).not.toHaveBeenCalled();
  });

  it("returns success:false with validation_failed on TypeValidationError", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    const { TypeValidationError } = await import("ai");
    const validationError = new TypeValidationError({
      value: { bad: true },
      cause: new Error("schema mismatch"),
    });
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockRejectedValue(
      validationError,
    );

    const result = await run(makeContext());

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.message).toContain("validation_failed");
    }
  });

  // -------------------------------------------------------------------------
  // Persist errors → OutcomeCode in message
  // -------------------------------------------------------------------------

  it("returns success:false with persist_transient on 429 from agent-data-api", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
      generatedNewsletter,
    );
    contentGenerationCreate.mockRejectedValue(
      new Error("Agent data API error: 429"),
    );

    const result = await run(makeContext());

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.message).toContain("persist_transient");
    }
  });

  it("returns success:false with persist_client_error on 400 from agent-data-api", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
      generatedNewsletter,
    );
    contentGenerationCreate.mockRejectedValue(
      new Error("Agent data API error: 400"),
    );

    const result = await run(makeContext());

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.message).toContain("persist_client_error");
    }
  });

  // -------------------------------------------------------------------------
  // Config + context propagation to generateNewsletterWithLlm
  // -------------------------------------------------------------------------

  it("passes the resolved model config and grouped sources to generateNewsletterWithLlm", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    const generateSpy = vi
      .spyOn(LlmGenerate, "generateNewsletterWithLlm")
      .mockResolvedValue(generatedNewsletter);

    const result = await run(makeContext());

    expect(result.success).toBe(true);
    expect(generateSpy).toHaveBeenCalledTimes(1);
    const secondArg = generateSpy.mock.calls[0]![1];
    expect(secondArg.model.model).toBe("gpt-4o");
    expect(secondArg.duplicateGuard.timezone).toBe("Asia/Jakarta");
  });

  it("passes tickerId, current date, and ticker subject to generateNewsletterWithLlm", async () => {
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    const generateSpy = vi
      .spyOn(LlmGenerate, "generateNewsletterWithLlm")
      .mockResolvedValue(generatedNewsletter);

    await run(makeContext());

    expect(generateSpy).toHaveBeenCalledTimes(1);
    const thirdArg = generateSpy.mock.calls[0]![2];
    expect(thirdArg.tickerId).toBe(TEST_TICKER_ID);
    expect(thirdArg.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(thirdArg.tickerSymbol).toBe("ZZAA");
    expect(thirdArg.tickerName).toBe("PT Contoh Satu Tbk");
  });

  // -------------------------------------------------------------------------
  // Subscription-driven translation
  // -------------------------------------------------------------------------

  describe("subscription-driven translation", () => {
    it("does not translate when no subscriber languages are returned", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(
        makeGetResponse({ subscriberLanguages: [] }),
      );
      contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
        generatedNewsletter,
      );

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(newsletterTranslationCreate).not.toHaveBeenCalled();
    });

    it("translates once per supported subscriber language and persists each", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(
        makeGetResponse({ subscriberLanguages: ["id"] }),
      );
      contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
        generatedNewsletter,
      );
      const translateSpy = vi
        .spyOn(TranslateNewsletter, "translateNewsletter")
        .mockResolvedValue({
          subject: "id subject",
          content: "id content",
          droppedPoints: [],
          promptTokens: 10,
          completionTokens: 5,
          totalTokens: 15,
        });
      newsletterTranslationCreate.mockResolvedValue({ message: "ok" });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(translateSpy).toHaveBeenCalledTimes(1);
      expect(translateSpy.mock.calls[0]![0].targetLanguage).toBe("id");
      expect(newsletterTranslationCreate).toHaveBeenCalledTimes(1);
      const createArg = newsletterTranslationCreate.mock.calls[0]![0];
      expect(createArg.newsletterId).toBe("nl-1");
      expect(createArg.language).toBe("id");
    });

    it("skips unsupported subscriber languages without translating", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(
        makeGetResponse({ subscriberLanguages: ["fr"] }),
      );
      contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
        generatedNewsletter,
      );
      const translateSpy = vi.spyOn(TranslateNewsletter, "translateNewsletter");

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(translateSpy).not.toHaveBeenCalled();
      expect(newsletterTranslationCreate).not.toHaveBeenCalled();
    });

    it("does not fail the run when translation throws (best-effort)", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(
        makeGetResponse({ subscriberLanguages: ["id"] }),
      );
      contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
        generatedNewsletter,
      );
      vi.spyOn(TranslateNewsletter, "translateNewsletter").mockRejectedValue(
        new Error("translation boom"),
      );

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(newsletterTranslationCreate).not.toHaveBeenCalled();
    });
  });

  // -------------------------------------------------------------------------
  // Diagnostic write
  // -------------------------------------------------------------------------

  describe("diagnostic write", () => {
    it("calls contentGenerationRuns.create with outcome=success on the happy path", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(makeGetResponse());
      contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-1" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
        generatedNewsletter,
      );

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(contentGenerationRunsCreate).toHaveBeenCalledOnce();
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];
      expect(callArg.outcome).toBe("success");
      expect(callArg.stage).toBeNull();
      expect(callArg.errorCode).toBeNull();
      expect(callArg.agentId).toBe("content-generation");
      expect(callArg.tickerId).toBe(TEST_TICKER_ID);
      expect(callArg.durationMs).toBeGreaterThanOrEqual(0);
    });

    it("calls contentGenerationRuns.create with errorCode=skipped_insufficient_sources for a one-item issue", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(
        makeGetResponse({ dataSources: [testSources[0]] }),
      );
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-thin" });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(contentGenerationCreate).not.toHaveBeenCalled();
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];

      expect(callArg.errorCode).toBe("skipped_insufficient_sources");
      expect(callArg.stage).toBe("precheck");
      expect(LlmGenerate.generateNewsletterWithLlm).not.toHaveBeenCalled();
      expect(callArg.message).toContain("before generation");
      expect(callArg.details).toMatchObject({
        candidateArticleCount: 1,
        candidateSectionCount: 1,
      });
    });

    it("separates a post-generation drop from a precheck skip, and records the counts", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(makeGetResponse());
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-dropped" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue({
        ...generatedNewsletter,
        content: JSON.stringify({
          version: 1,
          sections: [
            {
              key: "competitive-landscape",
              articles: [
                {
                  title: "Peer expands",
                  url: "https://example.com/b",
                  points: ["A peer opened a branch."],
                },
              ],
            },
          ],
        }),
      });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(LlmGenerate.generateNewsletterWithLlm).toHaveBeenCalledTimes(1);
      expect(contentGenerationCreate).not.toHaveBeenCalled();
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];

      expect(callArg.errorCode).toBe("skipped_nothing_survived_generation");
      expect(callArg.stage).toBe("validate");
      expect(callArg.outcome).toBe("skipped");
      expect(callArg.message).toContain("1 article(s) across 1 section(s)");
      expect(callArg.details).toMatchObject({
        renderedArticleCount: 1,
        renderedSectionCount: 1,
      });
    });

    it("skips and records the failure counts when content checks reject every article", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(makeGetResponse());
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-empty" });
      const summaryFailures = LlmGenerate.countSummaryFailureReasons([
        { status: "failed", reason: "points_unusable" },
        { status: "failed", reason: "title_figure_uncovered" },
      ]);
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockRejectedValue(
        new LlmGenerate.EmptyNewsletterError(
          "Every selected article failed to summarize",
          { summaryFailures },
        ),
      );

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(contentGenerationCreate).not.toHaveBeenCalled();
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];

      expect(callArg.errorCode).toBe("skipped_nothing_survived_generation");
      expect(callArg.outcome).toBe("skipped");
      expect(callArg.message).toContain(
        "Every selected article failed to summarize",
      );
      expect(callArg.details).toMatchObject({
        renderedArticleCount: 0,
        summaryFailures,
      });
    });

    it("skips when article selection leaves nothing", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(makeGetResponse());
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-none" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockRejectedValue(
        new LlmGenerate.EmptyNewsletterError(
          "Article selection produced no articles for the newsletter",
        ),
      );

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];

      expect(callArg.errorCode).toBe("skipped_nothing_survived_generation");
      expect(callArg.details).not.toHaveProperty("summaryFailures");
    });

    it("fails with the model error's own code when the summary calls failed", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(makeGetResponse());
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-outage" });
      const { APICallError } = await import("ai");
      const summaryFailures = LlmGenerate.countSummaryFailureReasons([
        { status: "failed", reason: "llm_error" },
        { status: "failed", reason: "points_unusable" },
      ]);
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockRejectedValue(
        new LlmGenerate.EmptyNewsletterError(
          "Every selected article failed to summarize",
          {
            summaryFailures,
            llmError: {
              cause: new APICallError({
                message: "Service unavailable",
                url: "https://gateway.example.com/v1",
                requestBodyValues: {},
                statusCode: 503,
                isRetryable: true,
              }),
            },
          },
        ),
      );

      const result = await run(makeContext());

      expect(result.success).toBe(false);
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];

      expect(callArg.errorCode).toBe("openai_retry_exhausted");
      expect(callArg.details).toMatchObject({
        llmError: { message: "Service unavailable", statusCode: 503 },
        summaryFailures,
      });
    });

    it("calls contentGenerationRuns.create with errorCode=no_sources on the no-sources path", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(
        makeGetResponse({ dataSources: [] }),
      );
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-2" });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(contentGenerationRunsCreate).toHaveBeenCalledOnce();
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];
      expect(callArg.errorCode).toBe("no_sources");
    });

    it("calls contentGenerationRuns.create with errorCode=skipped_fresh_newsletter_exists on the duplicate path", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: true,
        newsletterId: "nl-existing",
      });
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-3" });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];
      expect(callArg.errorCode).toBe("skipped_fresh_newsletter_exists");
    });

    it("regenerates today's newsletter when force is set", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: true,
        newsletterId: "nl-existing",
        newsletterCreatedAt: "2026-08-05T00:00:00.000Z",
        analyzedSinceCount: 4,
      });
      contentGenerationGet.mockResolvedValue(makeGetResponse());
      contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-2" });
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-forced" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
        generatedNewsletter,
      );

      const result = await run(
        makeContext({ input: { tickerId: TEST_TICKER_ID, force: true } }),
      );

      expect(result.success).toBe(true);
      expect(contentGenerationCreate).toHaveBeenCalledTimes(1);
    });

    it("still skips today's newsletter when force is absent", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: true,
        newsletterId: "nl-existing",
        newsletterCreatedAt: "2026-08-05T00:00:00.000Z",
        analyzedSinceCount: 4,
      });
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-skip" });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      expect(contentGenerationCreate).not.toHaveBeenCalled();
    });

    it("calls contentGenerationRuns.create with errorCode=skipped_fresh_newsletter_stale_analysis when newer sections exist", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: true,
        newsletterId: "nl-existing",
        newsletterCreatedAt: "2026-08-05T00:00:00.000Z",
        analyzedSinceCount: 7,
      });
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-stale" });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];
      expect(callArg.errorCode).toBe("skipped_fresh_newsletter_stale_analysis");
    });

    it("keeps errorCode=skipped_fresh_newsletter_exists when no newer sections exist", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: true,
        newsletterId: "nl-existing",
        newsletterCreatedAt: "2026-08-05T00:00:00.000Z",
        analyzedSinceCount: 0,
      });
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id-fresh" });

      const result = await run(makeContext());

      expect(result.success).toBe(true);
      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];
      expect(callArg.errorCode).toBe("skipped_fresh_newsletter_exists");
    });

    it("swallows diagnostic write failure and does not change the primary AgentRunResult", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(makeGetResponse());
      contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
      contentGenerationRunsCreate.mockRejectedValue(new Error("diag boom"));
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
        generatedNewsletter,
      );

      const result = await run(makeContext());

      expect(result.success).toBe(true);
    });

    it("forwards newsletterId from persist response to the diagnostic record on success", async () => {
      contentGenerationNewslettersLatestGet.mockResolvedValue({
        hasNewsletter: false,
        newsletterId: null,
      });
      contentGenerationGet.mockResolvedValue(makeGetResponse());
      contentGenerationCreate.mockResolvedValue({
        message: "ok",
        id: "nl-success-id",
      });
      contentGenerationRunsCreate.mockResolvedValue({ id: "run-id" });
      vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
        generatedNewsletter,
      );

      await run(makeContext());

      const callArg = contentGenerationRunsCreate.mock.calls[0]![0];
      expect(callArg.newsletterId).toBe("nl-success-id");
    });
  });
});

// ---------------------------------------------------------------------------
// Provenance fields in contentGeneration.create
// ---------------------------------------------------------------------------

describe("provenance fields in contentGeneration.create", () => {
  beforeEach(() => {
    tickerGet.mockReset();
    tickerGet.mockResolvedValue({
      symbol: "ZZAA",
      name: "PT Contoh Satu Tbk",
      aliases: [],
    });
    contentGenerationGet.mockReset();
    contentGenerationCreate.mockReset();
    contentGenerationNewslettersLatestGet.mockReset();
    contentGenerationRunsCreate.mockReset();
    newsletterTranslationCreate.mockReset();
    contentGenerationNewslettersLatestGet.mockResolvedValue({
      hasNewsletter: false,
      newsletterId: null,
    });
    contentGenerationGet.mockResolvedValue(makeGetResponse());
    contentGenerationCreate.mockResolvedValue({ message: "ok", id: "nl-1" });
    contentGenerationRunsCreate.mockResolvedValue({ id: "run-id" });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("calls contentGeneration.create with all provenance fields on the success path", async () => {
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
      generatedNewsletter,
    );

    await run(makeContext());

    expect(contentGenerationCreate).toHaveBeenCalledTimes(1);
    const callArg = contentGenerationCreate.mock.calls[0]![0];
    expect(callArg.model).toBe("gpt-4o");
    expect(typeof callArg.agentVersion).toBe("string");
    expect(typeof callArg.configVersion).toBe("string");
    expect(typeof callArg.promptHash).toBe("string");
    expect(callArg.configSnapshotId).toBe(callArg.configVersion);
    expect(callArg.promptTokens).toBe(100);
    expect(callArg.completionTokens).toBe(50);
    expect(callArg.totalTokens).toBe(150);
  });

  it("uses the model from config.model.model as the provenance model field", async () => {
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue(
      generatedNewsletter,
    );

    await run(
      makeContext({
        config: { model: { ...baseConfig.model, model: "gpt-4o-mini" } },
      }),
    );

    const callArg = contentGenerationCreate.mock.calls[0]![0];
    expect(callArg.model).toBe("gpt-4o-mini");
  });

  it("produces different promptHash values when source content changes", async () => {
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValueOnce({
      ...generatedNewsletter,
      resolvedUserPrompt: "prompt one",
    });
    await run(makeContext());
    const firstHash = contentGenerationCreate.mock.calls[0]![0].promptHash;

    contentGenerationCreate.mockClear();
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValueOnce({
      ...generatedNewsletter,
      resolvedUserPrompt: "prompt two — different",
    });
    await run(makeContext());
    const secondHash = contentGenerationCreate.mock.calls[0]![0].promptHash;

    expect(firstHash).not.toBe(secondHash);
  });

  it("passes undefined for token fields and logs a warning when LLM usage is absent", async () => {
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockResolvedValue({
      ...generatedNewsletter,
      promptTokens: null,
      completionTokens: null,
      totalTokens: null,
    });

    await run(makeContext());

    const callArg = contentGenerationCreate.mock.calls[0]![0];
    expect(callArg.promptTokens).toBeUndefined();
    expect(callArg.completionTokens).toBeUndefined();
    expect(callArg.totalTokens).toBeUndefined();
    const { logger } = await import("@workspace/logger");
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ tickerId: TEST_TICKER_ID }),
      "Token usage absent from LLM response; storing null for token fields",
    );
  });

  it("does not call contentGeneration.create when LLM generation fails", async () => {
    vi.spyOn(LlmGenerate, "generateNewsletterWithLlm").mockRejectedValue(
      new Error("llm boom"),
    );

    const result = await run(makeContext());

    expect(result.success).toBe(false);
    expect(contentGenerationCreate).not.toHaveBeenCalled();
  });
});
