/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import { insightsPayloadSchema } from "@workspace/agent-data-api-contract";

import { createPageCollectionInsightsProvider } from "./page-collection-insights-provider.js";

const NOW = new Date("2026-06-08T12:00:00.000Z");

function makeRun(
  overrides: {
    tickerId?: string;
    startedAt?: Date;
    status?: string;
    agentId?: string | null;
    saved?: number;
    excluded?: number;
    byReason?: Record<string, number>;
  } = {},
) {
  const agentId =
    "agentId" in overrides ? overrides.agentId : "page-collection";
  return {
    tickerId: overrides.tickerId ?? "ticker-1",
    startedAt: overrides.startedAt ?? new Date("2026-06-07T08:00:00.000Z"),
    status: overrides.status ?? "success",
    snapshot: {
      ...(agentId != null ? { agentId } : {}),
      cost: { searchCredits: 0 },
      result: {
        saved: overrides.saved ?? 5,
        excluded: overrides.excluded ?? 3,
        byReason: overrides.byReason ?? { existing: 3 },
      },
      timing: { totalMs: 20000 },
    },
  };
}

function makeSourceHealth(overrides?: {
  listingUrl?: string;
  runDate?: Date;
  discovered?: boolean;
  itemCount?: number;
  winningStrategy?: string | null;
  failureCount?: number;
}) {
  return {
    listingUrl: overrides?.listingUrl ?? "https://example.com/feed",
    runDate: overrides?.runDate ?? new Date("2026-06-07T00:00:00.000Z"),
    discovered: overrides?.discovered ?? true,
    itemCount: overrides?.itemCount ?? 10,
    winningStrategy: overrides?.winningStrategy ?? "rss",
    failureCount: overrides?.failureCount ?? 0,
  };
}

function makeDataSource(overrides?: {
  tickerId?: string;
  url?: string;
  createdAt?: Date;
  metadata?: object | null;
  ticker?: { symbol: string };
}) {
  return {
    tickerId: overrides?.tickerId ?? "ticker-1",
    url: overrides?.url ?? "https://publisher.com/article-1",
    createdAt: overrides?.createdAt ?? new Date(),
    metadata: overrides?.metadata ?? { provider: "serper" },
    ticker: overrides?.ticker ?? { symbol: "ZZAA" },
  };
}

function makeDeps(overrides?: {
  runs?: ReturnType<typeof makeRun>[];
  sourceHealth?: ReturnType<typeof makeSourceHealth>[];
  dataSources?: ReturnType<typeof makeDataSource>[];
}) {
  const runs = overrides?.runs ?? [makeRun()];
  const sourceHealth = overrides?.sourceHealth ?? [makeSourceHealth()];
  const dataSources = overrides?.dataSources ?? [makeDataSource()];

  return {
    dataCollectionRun: {
      findMany: async () => runs,
    },
    discoverySourceHealth: {
      findMany: async () => sourceHealth,
    },
    dataSource: {
      findMany: async () => dataSources,
    },
  };
}

describe("createPageCollectionInsightsProvider", () => {
  it("returns a payload that parses through insightsPayloadSchema", async () => {
    const provider = createPageCollectionInsightsProvider(makeDeps());
    const payload = await provider.compute({ window: "7d" });

    const parsed = insightsPayloadSchema.parse(payload);

    expect(parsed.agentId).toBe("page-collection");
    expect(parsed.window).toBe("7d");
    expect(typeof parsed.generatedAt).toBe("string");
    expect(Array.isArray(parsed.kpis)).toBe(true);
    expect(Array.isArray(parsed.alerts)).toBe(true);
    expect(Array.isArray(parsed.sections)).toBe(true);
  });

  it("includes a funnel section with correct stage ordering", async () => {
    const provider = createPageCollectionInsightsProvider(
      makeDeps({
        runs: [makeRun({ saved: 20, excluded: 80 })],
      }),
    );

    const payload = await provider.compute({ window: "7d" });
    const funnel = payload.sections.find((s) => s.id === "what-funnel");

    expect(funnel).toBeDefined();
    expect(funnel!.widget.kind).toBe("funnel");
    if (funnel!.widget.kind === "funnel") {
      expect(funnel!.widget.stages[0]!.label).toBe("Considered");
      expect(funnel!.widget.stages[0]!.value).toBe(100);
      expect(funnel!.widget.stages[1]!.label).toBe("Saved");
      expect(funnel!.widget.stages[1]!.value).toBe(20);
    }
  });

  it("names the main drop reason in the alert and points to its table", async () => {
    const run = makeRun({
      saved: 1,
      excluded: 30,
      byReason: { existing: 25, relevance: 5 },
    });
    const provider = createPageCollectionInsightsProvider(
      makeDeps({ runs: [run] }),
    );

    const payload = await provider.compute({ window: "7d" });

    expect(
      payload.alerts.find((alert) => alert.id === "high-drop-rate"),
    ).toMatchObject({
      message: expect.stringContaining('"Already saved"'),
      sectionRef: "why-drops-by-design",
    });
  });

  it("aggregates snapshot drop reasons into the drop reason tables", async () => {
    const provider = createPageCollectionInsightsProvider(
      makeDeps({
        runs: [
          makeRun({
            saved: 5,
            excluded: 18,
            byReason: { existing: 10, freshness: 5, contentQuality: 3 },
          }),
        ],
      }),
    );

    const payload = await provider.compute({ window: "7d" });
    const reasons = payload.sections
      .filter((section) => section.id.startsWith("why-drops-"))
      .flatMap((section) =>
        section.widget.kind === "table" ? section.widget.rows : [],
      )
      .map((row) => row.slice(0, 2));

    expect(reasons).toEqual([
      ["Too old or dated in the future", 5],
      ["contentQuality", 3],
      ["Already saved", 10],
    ]);
  });

  it("caps per-ticker bars at TOP_N + Other bucket", async () => {
    const manyTickers = Array.from({ length: 15 }, (_, i) =>
      makeDataSource({
        tickerId: `ticker-${i}`,
        url: `https://pub${i}.com/a`,
        ticker: { symbol: `TICK${i}` },
      }),
    );

    const provider = createPageCollectionInsightsProvider(
      makeDeps({ dataSources: manyTickers }),
    );

    const payload = await provider.compute({ window: "7d" });
    const tickerBar = payload.sections.find((s) => s.id === "who-per-ticker");

    expect(tickerBar).toBeDefined();
    if (tickerBar!.widget.kind === "categoryBar") {
      expect(tickerBar!.widget.bars.length).toBeLessThanOrEqual(11);
      const other = tickerBar!.widget.bars.find((b) => b.label === "Other");
      expect(other).toBeDefined();
    }
  });

  it("emits a strategy mix breakdown from DiscoverySourceHealth", async () => {
    const provider = createPageCollectionInsightsProvider(
      makeDeps({
        sourceHealth: [
          makeSourceHealth({ winningStrategy: "rss" }),
          makeSourceHealth({ winningStrategy: "rss" }),
          makeSourceHealth({ winningStrategy: "sitemap" }),
        ],
      }),
    );

    const payload = await provider.compute({ window: "7d" });
    const strategySection = payload.sections.find(
      (s) => s.id === "how-strategy-mix",
    );

    expect(strategySection).toBeDefined();
    if (strategySection!.widget.kind === "breakdown") {
      const rss = strategySection!.widget.slices.find((s) => s.label === "rss");
      expect(rss?.value).toBe(2);
      expect(rss?.fraction).toBeCloseTo(2 / 3);
    }
  });

  it("emits a provider mix breakdown from DataSource metadata", async () => {
    const provider = createPageCollectionInsightsProvider(
      makeDeps({
        dataSources: [
          makeDataSource({ metadata: { provider: "serper" } }),
          makeDataSource({ metadata: { provider: "serper" } }),
          makeDataSource({ metadata: { provider: "other" } }),
        ],
      }),
    );

    const payload = await provider.compute({ window: "7d" });
    const providerSection = payload.sections.find(
      (s) => s.id === "how-provider-mix",
    );

    expect(providerSection).toBeDefined();
    if (providerSection!.widget.kind === "breakdown") {
      const serper = providerSection!.widget.slices.find(
        (s) => s.label === "serper",
      );
      expect(serper?.value).toBe(2);
    }
  });

  it("computes KPI deltas from the prior period", async () => {
    const recentRun = makeRun({
      startedAt: new Date("2026-06-07T08:00:00.000Z"),
      saved: 10,
    });

    const provider = createPageCollectionInsightsProvider(
      makeDeps({ runs: [recentRun] }),
    );

    const payload = await provider.compute({ window: "7d" });
    const articleKpi = payload.kpis.find((k) => k.id === "articles_collected");

    expect(articleKpi).toBeDefined();
    expect(articleKpi!.value).toBe(10);
    expect(typeof articleKpi!.delta).toBe("number");
  });

  it("emits a consecutive-failure alert when a source fails 3+ days", async () => {
    const failedSource = "https://bad-feed.example.com/rss";
    const provider = createPageCollectionInsightsProvider(
      makeDeps({
        sourceHealth: [
          makeSourceHealth({
            listingUrl: failedSource,
            discovered: false,
            failureCount: 1,
          }),
          makeSourceHealth({
            listingUrl: failedSource,
            discovered: false,
            failureCount: 1,
          }),
          makeSourceHealth({
            listingUrl: failedSource,
            discovered: false,
            failureCount: 1,
          }),
        ],
      }),
    );

    const payload = await provider.compute({ window: "7d" });
    const failAlert = payload.alerts.find((a) =>
      a.id.startsWith("consecutive-fail-"),
    );

    expect(failAlert).toBeDefined();
    expect(failAlert!.severity).toBe("warning");
  });

  it("returns a valid payload when all inputs are empty", async () => {
    const provider = createPageCollectionInsightsProvider(
      makeDeps({ runs: [], sourceHealth: [], dataSources: [] }),
    );

    const payload = await provider.compute({ window: "7d" });
    const parsed = insightsPayloadSchema.parse(payload);

    expect(parsed.kpis).toHaveLength(4);
    expect(parsed.alerts).toHaveLength(0);
  });
});
