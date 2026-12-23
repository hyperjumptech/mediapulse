/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";

import { fetchProviderEntrySchema } from "./fetch-providers/schemas";
import {
  acceptablePublishedDate,
  MAX_BACKFILL_AGE_DAYS,
  fetchSourceBodies,
  type FetchSourceBodiesConfig,
  type RequestedFetchSource,
} from "./fetch-source-bodies";
import type { WebFetchOutcome, WebSearchResult } from "./web-fetch";

const makeConfig = (
  overrides?: Partial<FetchSourceBodiesConfig>,
): FetchSourceBodiesConfig => ({
  maxFetches: 18,
  providers: [
    fetchProviderEntrySchema.parse({ provider: "serper", apiKey: "test-key" }),
  ],
  deadUrlCache: { enabled: true, skipLookupBatchSize: 50 },
  hostErrorBreaker: { enabled: true, minAttempts: 5, errorRateThreshold: 0.5 },
  ...overrides,
});

const successOutcome = (
  url: string,
  content: string,
  provider = "serper",
): WebFetchOutcome => ({
  success: {
    url,
    title: "Title",
    content,
    tickerId: "",
    searchQueryId: "",
    searchQueryText: "",
    serpIndex: 0,
    provider: provider as never,
  },
  failures: [],
});

const failureOutcome = (url: string): WebFetchOutcome => ({
  success: null,
  failures: [
    {
      url,
      queryId: "",
      tickerId: "ticker-1",
      provider: "serper",
      errorCategory: "provider_http_error",
      message: "not found",
      retryable: false,
      httpStatus: 404,
    },
  ],
});

describe("fetchSourceBodies", () => {
  it("returns early with zero counters when nothing is requested", async () => {
    const persistFetchedContent = vi.fn();

    const result = await fetchSourceBodies(
      [],
      makeConfig(),
      { tickerId: "ticker-1" },
      { persistFetchedContent },
    );

    expect(result.counters.requested).toBe(0);
    expect(persistFetchedContent).not.toHaveBeenCalled();
  });

  it("caps requests at maxFetches, keeping the highest sectionScore", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-low",
        url: "https://x/low",
        title: "Low",
        sectionScore: 0.5,
      },
      {
        dataSourceId: "ds-high",
        url: "https://x/high",
        title: "High",
        sectionScore: 0.9,
      },
      {
        dataSourceId: "ds-mid",
        url: "https://x/mid",
        title: "Mid",
        sectionScore: 0.7,
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockImplementation((inputs: WebSearchResult[]) =>
        Promise.resolve(
          inputs.map((input) => successOutcome(input.url, "body")),
        ),
      );
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 2 });

    const result = await fetchSourceBodies(
      requested,
      makeConfig({ maxFetches: 2 }),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    const fetchedInputs = performWebFetchFn.mock
      .calls[0]![0] as WebSearchResult[];
    const fetchedUrls = fetchedInputs.map((input) => input.url);

    expect(result.counters.droppedByCap).toBe(1);
    expect(result.counters.attempted).toBe(2);
    expect(fetchedUrls).toEqual(["https://x/high", "https://x/mid"]);
    expect(result.fetchedContentById.has("ds-low")).toBe(false);
  });

  it("fetches a description citing a figure ahead of a better-scoring one that cites none", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-no-figure",
        url: "https://x/no-figure",
        title: "No figure",
        sectionScore: 0.9,
      },
      {
        dataSourceId: "ds-figure",
        url: "https://x/figure",
        title: "Figure",
        sectionScore: 0.4,
        citesFigure: true,
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockImplementation((inputs: WebSearchResult[]) =>
        Promise.resolve(
          inputs.map((input) => successOutcome(input.url, "body")),
        ),
      );

    await fetchSourceBodies(
      requested,
      makeConfig({ maxFetches: 1 }),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent: vi.fn().mockResolvedValue({ updatedCount: 1 }),
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    const fetchedInputs = performWebFetchFn.mock
      .calls[0]![0] as WebSearchResult[];

    expect(fetchedInputs.map((input) => input.url)).toEqual([
      "https://x/figure",
    ]);
  });

  it("persists passing bodies and returns them keyed by data-source id", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-1",
        url: "https://x/1",
        title: "One",
        sectionScore: 0.9,
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([
        successOutcome("https://x/1", "Full body one", "serper"),
      ]);
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 1 });

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    expect(persistFetchedContent).toHaveBeenCalledWith([
      {
        dataSourceId: "ds-1",
        content: "Full body one",
        fetchProvider: "serper",
      },
    ]);
    expect(result.fetchedContentById.get("ds-1")).toEqual({
      content: "Full body one",
      fetchProvider: "serper",
    });
    expect(result.counters.fetchSucceeded).toBe(1);
    expect(result.counters.persisted).toBe(1);
  });

  it("derives publishedAt from the fetched body when the row carries none", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-1",
        url: "https://news.example.co.id/undated",
        title: "One",
      },
    ];
    const oneDayAgoInWholeSeconds =
      Math.floor((Date.now() - 86_400_000) / 1000) * 1000;
    const recentPublishedAt = new Date(oneDayAgoInWholeSeconds).toISOString();
    const body = `<meta property="article:published_time" content="${recentPublishedAt}" /> MerekDua siap gelontorkan`;
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([
        successOutcome("https://news.example.co.id/undated", body, "serper"),
      ]);
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 1 });

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    expect(persistFetchedContent).toHaveBeenCalledWith([
      {
        dataSourceId: "ds-1",
        content: body,
        fetchProvider: "serper",
        publishedAt: recentPublishedAt,
      },
    ]);
    expect(result.fetchedContentById.get("ds-1")?.publishedAt).toBe(
      recentPublishedAt,
    );
  });

  it("persists the body but drops a future-dated publishedAt", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-1",
        url: "https://berita.example.id/kado-bsc-mdr-qris-0",
        title: "Kado BSC untuk HUT ke-81 RI, Luncurkan MDR QRIS 0%",
      },
    ];
    const body =
      '<meta property="article:published_time" content="2126-10-01T00:00:00Z" /> Kebijakan MDR QRIS 0% berlaku mulai 1 Oktober.';
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([
        successOutcome(
          "https://berita.example.id/kado-bsc-mdr-qris-0",
          body,
          "serper",
        ),
      ]);
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 1 });

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    expect(persistFetchedContent).toHaveBeenCalledWith([
      {
        dataSourceId: "ds-1",
        content: body,
        fetchProvider: "serper",
      },
    ]);
    expect(result.fetchedContentById.get("ds-1")?.publishedAt).toBeUndefined();
    expect(result.fetchedContentById.get("ds-1")?.content).toBe(body);
  });

  it("omits publishedAt when the body carries no date signal", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-1",
        url: "https://news.example.co.id/undated",
        title: "One",
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([
        successOutcome(
          "https://news.example.co.id/undated",
          "No date anywhere",
          "serper",
        ),
      ]);
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 1 });

    await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    expect(persistFetchedContent).toHaveBeenCalledWith([
      {
        dataSourceId: "ds-1",
        content: "No date anywhere",
        fetchProvider: "serper",
      },
    ]);
  });

  it("drops a gate-failed body without persisting or citing it", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-junk",
        url: "https://x/junk",
        title: "Junk",
        sectionScore: 0.9,
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([
        successOutcome("https://x/junk", "429 too many requests"),
      ]);
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 0 });
    const recordDeadUrls = vi.fn().mockResolvedValue(undefined);

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        recordDeadUrls,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({
          blocked: true,
          reason: "content_too_short",
        }),
      },
    );

    expect(result.droppedByGateIds.has("ds-junk")).toBe(true);
    expect(result.fetchedContentById.has("ds-junk")).toBe(false);
    expect(persistFetchedContent).not.toHaveBeenCalled();
    expect(result.counters.gateDropped).toBe(1);
  });

  it("records a failed fetch and reports it in counters", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-dead",
        url: "https://x/dead",
        title: "Dead",
        sectionScore: 0.9,
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([failureOutcome("https://x/dead")]);
    const persistFetchedContent = vi.fn();
    const recordDeadUrls = vi.fn().mockResolvedValue(undefined);

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        recordDeadUrls,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    expect(result.counters.fetchFailed).toBe(1);
    expect(persistFetchedContent).not.toHaveBeenCalled();
    expect(recordDeadUrls).toHaveBeenCalledTimes(1);
  });

  it("emits a succeeded fetch event carrying the triage reason and provider", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-ok",
        url: "https://x/ok",
        title: "Ok",
        sectionScore: 0.9,
        reason: "description too thin",
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([
        successOutcome("https://x/ok", "Full body", "serper"),
      ]);
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 1 });

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    expect(result.fetchEvents).toEqual([
      {
        dataSourceId: "ds-ok",
        reason: "description too thin",
        provider: "serper",
        status: "succeeded",
      },
    ]);
  });

  it("emits a gate_dropped fetch event keeping the resolved provider", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-junk",
        url: "https://x/junk",
        title: "Junk",
        sectionScore: 0.9,
        reason: "bare headline",
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([
        successOutcome("https://x/junk", "429 too many requests", "serper"),
      ]);
    const persistFetchedContent = vi.fn();
    const recordDeadUrls = vi.fn().mockResolvedValue(undefined);

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        recordDeadUrls,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({
          blocked: true,
          reason: "content_too_short",
        }),
      },
    );

    expect(result.fetchEvents).toEqual([
      {
        dataSourceId: "ds-junk",
        reason: "bare headline",
        provider: "serper",
        status: "gate_dropped",
      },
    ]);
  });

  it("emits a fetch_failed event with a null provider when no body comes back", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-dead",
        url: "https://x/dead",
        title: "Dead",
        sectionScore: 0.9,
        reason: "cut off mid-thought",
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([failureOutcome("https://x/dead")]);
    const persistFetchedContent = vi.fn();
    const recordDeadUrls = vi.fn().mockResolvedValue(undefined);

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        recordDeadUrls,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    expect(result.fetchEvents).toEqual([
      {
        dataSourceId: "ds-dead",
        reason: "cut off mid-thought",
        provider: null,
        status: "fetch_failed",
      },
    ]);
  });

  it("skips URLs cached as dead before fetching", async () => {
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-live",
        url: "https://x/live",
        title: "Live",
        sectionScore: 0.9,
      },
      {
        dataSourceId: "ds-dead",
        url: "https://x/dead",
        title: "Dead",
        sectionScore: 0.8,
      },
    ];
    const performWebFetchFn = vi
      .fn()
      .mockImplementation((inputs: WebSearchResult[]) =>
        Promise.resolve(
          inputs.map((input) => successOutcome(input.url, "body")),
        ),
      );
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 1 });
    const lookupDeadUrls = vi
      .fn()
      .mockResolvedValue({ deadUrls: ["https://x/dead"] });

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        lookupDeadUrls,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    const fetchedInputs = performWebFetchFn.mock
      .calls[0]![0] as WebSearchResult[];

    expect(result.counters.droppedByDeadUrlCache).toBe(1);
    expect(fetchedInputs.map((input) => input.url)).toEqual(["https://x/live"]);
  });

  it("retries once a fetch that failed only with retryable errors", async () => {
    // Arrange
    const requested: RequestedFetchSource[] = [
      {
        dataSourceId: "ds-slow",
        url: "https://www.example.go.id/siaran-pers/slow",
        title: "Slow",
        sectionScore: 0.9,
      },
      {
        dataSourceId: "ds-gone",
        url: "https://x/gone",
        title: "Gone",
        sectionScore: 0.8,
      },
    ];
    const timeoutOutcome: WebFetchOutcome = {
      success: null,
      failures: [
        {
          url: "https://www.example.go.id/siaran-pers/slow",
          queryId: "",
          tickerId: "ticker-1",
          provider: "serper",
          errorCategory: "timeout_error",
          message: "timed out",
          retryable: true,
        },
      ],
    };
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValueOnce([timeoutOutcome, failureOutcome("https://x/gone")])
      .mockResolvedValueOnce([
        successOutcome("https://www.example.go.id/siaran-pers/slow", "body"),
      ]);
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 1 });

    // Act
    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    // Assert
    const retriedInputs = performWebFetchFn.mock
      .calls[1]![0] as WebSearchResult[];
    expect(performWebFetchFn).toHaveBeenCalledTimes(2);
    expect(retriedInputs.map((input) => input.url)).toEqual([
      "https://www.example.go.id/siaran-pers/slow",
    ]);
    expect(result.counters.retried).toBe(1);
    expect(result.counters.fetchSucceeded).toBe(1);
    expect(result.counters.fetchFailed).toBe(1);
    expect(result.fetchedContentById.has("ds-slow")).toBe(true);
  });

  it("stores the whole article when the page fetched is only a part of it", async () => {
    // Arrange
    const url = "https://market.bisnis.com/read/20260825/192/1/contoh-laba";
    const pageOne = "Pendapatan perseroan mencapai Rp1,77 triliun.";
    const whole = `${pageOne}\n\nLaba bersih naik 10,9%.`;
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValueOnce([successOutcome(url, pageOne)])
      .mockResolvedValueOnce([successOutcome(`${url}/All`, whole)]);
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 1 });

    // Act
    const result = await fetchSourceBodies(
      [{ dataSourceId: "ds-1", url, title: "Contoh", sectionScore: 0.9 }],
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    // Assert
    expect(persistFetchedContent).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ dataSourceId: "ds-1", content: whole }),
    ]);
    expect(result.counters.wholeArticles).toBe(1);
    expect(result.counters.fetchSucceeded).toBe(1);
  });

  it("keeps the page and records no dead URL when the whole article fails", async () => {
    // Arrange
    const url = "https://market.bisnis.com/read/20260825/192/1/contoh-laba";
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValueOnce([successOutcome(url, "Isi halaman pertama.")])
      .mockResolvedValueOnce([failureOutcome(`${url}/All`)]);
    const recordDeadUrls = vi.fn();

    // Act
    const result = await fetchSourceBodies(
      [{ dataSourceId: "ds-1", url, title: "Contoh", sectionScore: 0.9 }],
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent: vi.fn().mockResolvedValue({ updatedCount: 1 }),
        recordDeadUrls,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    // Assert
    expect(result.fetchedContentById.get("ds-1")?.content).toBe(
      "Isi halaman pertama.",
    );
    expect(result.counters.fetchFailed).toBe(0);
    expect(recordDeadUrls).not.toHaveBeenCalled();
  });

  it("does not retry when no failure is retryable", async () => {
    // Arrange
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([failureOutcome("https://x/gone")]);

    // Act
    const result = await fetchSourceBodies(
      [
        {
          dataSourceId: "ds-gone",
          url: "https://x/gone",
          title: "Gone",
          sectionScore: 0.9,
        },
      ],
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent: vi.fn(),
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    // Assert
    expect(performWebFetchFn).toHaveBeenCalledTimes(1);
    expect(result.counters.retried).toBe(0);
  });

  it("fetches an article on an AMP-rewrite host through its AMP page and records failures against the original URL", async () => {
    // Arrange
    const original =
      "https://timesindonesia.co.id/ekonomi/512345/okc-dorong-sektor-jasa-keuangan";
    const performWebFetchFn = vi
      .fn()
      .mockResolvedValue([failureOutcome(`${original}/amp`)]);
    const recordDeadUrls = vi.fn().mockResolvedValue(undefined);

    // Act
    await fetchSourceBodies(
      [
        {
          dataSourceId: "ds-times",
          url: original,
          title: "OKC Dorong Sektor Jasa Keuangan",
          sectionScore: 0.9,
        },
      ],
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent: vi.fn(),
        recordDeadUrls,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    // Assert
    const fetchedInputs = performWebFetchFn.mock
      .calls[0]![0] as WebSearchResult[];
    expect(fetchedInputs.map((input) => input.url)).toEqual([
      `${original}/amp`,
    ]);
    expect(recordDeadUrls).toHaveBeenCalledWith([
      expect.objectContaining({ url: original }),
    ]);
  });
});

describe("acceptablePublishedDate", () => {
  const now = new Date("2026-08-20T00:00:00Z");

  it("discards a date lifted from body text that lands in the future", () => {
    expect(
      acceptablePublishedDate(new Date("2026-10-01T00:00:00Z"), now),
    ).toBeUndefined();
  });

  it("keeps a date within the clock-skew tolerance", () => {
    const publishedAt = new Date("2026-08-20T18:00:00Z");

    expect(acceptablePublishedDate(publishedAt, now)).toBe(publishedAt);
  });

  it("keeps a moderately old date well inside the backfill age limit", () => {
    const publishedAt = new Date("2026-07-01T00:00:00Z");

    expect(acceptablePublishedDate(publishedAt, now)).toBe(publishedAt);
  });

  it("discards a date lifted from body text that predates any collectable article", () => {
    expect(
      acceptablePublishedDate(new Date("2025-01-01T00:00:00Z"), now),
    ).toBeUndefined();
  });

  it("keeps a date on the near side of the backfill age limit", () => {
    const publishedAt = new Date(
      now.getTime() - (MAX_BACKFILL_AGE_DAYS - 1) * 86_400_000,
    );

    expect(acceptablePublishedDate(publishedAt, now)).toBe(publishedAt);
  });

  it("discards a date past the backfill age limit", () => {
    const publishedAt = new Date(
      now.getTime() - (MAX_BACKFILL_AGE_DAYS + 1) * 86_400_000,
    );

    expect(acceptablePublishedDate(publishedAt, now)).toBeUndefined();
  });

  it("returns undefined when the page carried no extractable date", () => {
    expect(acceptablePublishedDate(null, now)).toBeUndefined();
  });
});

describe("fetchSourceBodies site names", () => {
  const outcomeWithSiteName = (
    url: string,
    siteName: string,
  ): WebFetchOutcome => {
    const outcome = successOutcome(url, "body");

    return {
      ...outcome,
      success: outcome.success
        ? { ...outcome.success, source: siteName }
        : null,
    };
  };

  it("drops a section site name and keeps the brand from a headline site name", async () => {
    const siteNameByUrl = new Map([
      ["https://metropolis.example.co.id/a", "Metropolis"],
      [
        "https://beritacontoh.com/b",
        "10 UMKM Pangan Tembus Jaringan Ritel MerekSatu Indonesia - Berita Contoh",
      ],
    ]);
    const requested: RequestedFetchSource[] = [...siteNameByUrl.keys()].map(
      (url, index) => ({
        dataSourceId: `ds-${index}`,
        url,
        title: "Title",
        sectionScore: 0.9,
      }),
    );
    const performWebFetchFn = vi
      .fn()
      .mockImplementation((inputs: WebSearchResult[]) =>
        Promise.resolve(
          inputs.map((input) =>
            outcomeWithSiteName(input.url, siteNameByUrl.get(input.url) ?? ""),
          ),
        ),
      );
    const persistFetchedContent = vi
      .fn()
      .mockResolvedValue({ updatedCount: 2 });

    const result = await fetchSourceBodies(
      requested,
      makeConfig(),
      { tickerId: "ticker-1" },
      {
        persistFetchedContent,
        performWebFetchFn: performWebFetchFn as never,
        runQualityGateFn: () => ({ blocked: false }),
      },
    );

    expect(result.fetchedContentById.get("ds-0")?.source).toBeUndefined();
    expect(result.fetchedContentById.get("ds-1")?.source).toBe("Berita Contoh");
  });
});
