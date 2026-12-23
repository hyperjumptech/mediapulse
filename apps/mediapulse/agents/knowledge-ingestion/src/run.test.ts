/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@mediapulse/env/agents-knowledge-ingestion", () => ({
  env: { AGENT_DATA_API_URL: "http://localhost:8081" },
}));

vi.mock("@workspace/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@workspace/logger")>();

  return {
    ...actual,
    logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
  };
});

import type { OrganonIngestionCandidate } from "@workspace/agent-data-api-contract";
import type { FetchSourceBodiesResult } from "@workspace/agent-ingestion";

import { ConfigSchema } from "./config-schema.js";
import { createRunHandler, type RunDependencies } from "./run.js";

const NOW = new Date("2026-11-17T03:00:00.000Z");
const PUBLISHER_IRI = "https://mediapulse.hyperjump.tech/id/publisher-example";
const PLACED_FOR = "https://mediapulse.hyperjump.tech/ontology#placedFor";
const ZZAB_IRI = "https://mediapulse.hyperjump.tech/id/zzab";
const ZZAC_IRI = "https://mediapulse.hyperjump.tech/id/zzac";
const ZZAB = {
  id: "ticker-zzab",
  symbol: "ZZAB",
  name: "PT Contoh Dua Tbk",
};
const ZZAC = {
  id: "ticker-zzac",
  symbol: "ZZAC",
  name: "PT Contoh Satu Tbk",
};

const candidate = (
  overrides: Partial<OrganonIngestionCandidate> = {},
): OrganonIngestionCandidate => ({
  canonicalUrl: "https://news.example.co.id/news/contoh-dua",
  url: "https://news.example.co.id/news/contoh-dua?utm_source=newsletter",
  title: "Contoh Dua buka gerai baru",
  description: "ZZAB membuka gerai baru.",
  content: "Isi artikel.",
  dataSourceId: "ds-1",
  dataSourceIds: ["ds-1"],
  publishedAt: "2026-11-14T01:30:00.000Z",
  registrableDomain: "example.co.id",
  sectionScore: 0.8,
  tickers: [ZZAB],
  sentTickerSymbols: [],
  ...overrides,
});

type FailedJobFixture =
  | string
  | { id: string; error: string; finishedAt: string };

const emptyFetchResult = (): FetchSourceBodiesResult => ({
  fetchedContentById: new Map(),
  droppedByGateIds: new Set(),
  counters: {
    requested: 0,
    droppedByCap: 0,
    droppedByDeadUrlCache: 0,
    attempted: 0,
    retried: 0,
    wholeArticles: 0,
    fetchSucceeded: 0,
    fetchFailed: 0,
    gateDropped: 0,
    persisted: 0,
  },
  fetchEvents: [],
});

const setup = ({
  candidates,
  fetchResult = emptyFetchResult(),
  publisherIri = PUBLISHER_IRI as string | null,
  failedJobs = [] as FailedJobFixture[],
  claimedJobIds = [] as string[],
}: {
  candidates: OrganonIngestionCandidate[];
  fetchResult?: FetchSourceBodiesResult;
  publisherIri?: string | null;
  failedJobs?: FailedJobFixture[];
  claimedJobIds?: string[];
}) => {
  const dataApi = {
    organonIngestionCandidates: {
      get: vi.fn().mockResolvedValue({ candidates }),
    },
    organonIngestionSends: {
      create: vi.fn().mockResolvedValue({ recordedCount: 1 }),
      get: vi.fn().mockResolvedValue({ sends: [] }),
    },
    organonIngestionRetries: {
      create: vi.fn().mockResolvedValue({ claimedJobIds }),
    },
    organonIngestionEmptyReadRetries: {
      create: vi
        .fn()
        .mockImplementation(({ organonJobIds }: { organonJobIds: string[] }) =>
          Promise.resolve({ claimedJobIds: organonJobIds }),
        ),
    },
    organonIngestionEvidenceChecks: {
      create: vi
        .fn()
        .mockImplementation(({ organonJobIds }: { organonJobIds: string[] }) =>
          Promise.resolve({ checkedJobIds: organonJobIds }),
        ),
    },
    contentGenerationFetchedContent: {
      create: vi.fn().mockResolvedValue({ updatedCount: 1 }),
    },
    contentGenerationFetchEvents: {
      create: vi.fn().mockResolvedValue({ recordedCount: 1 }),
    },
    dataCollectionDeadUrlsLookup: {
      create: vi.fn().mockResolvedValue({ deadUrls: [] }),
    },
    dataCollectionDeadUrlsRecord: { create: vi.fn().mockResolvedValue({}) },
  };
  let jobNumber = 0;
  const organon = {
    findPublisherIri: vi.fn().mockResolvedValue(publisherIri),
    createPublisher: vi.fn().mockResolvedValue(PUBLISHER_IRI),
    startIngestion: vi.fn().mockImplementation(async () => {
      jobNumber += 1;

      return { jobId: `job-${jobNumber}` };
    }),
    listFailedJobs: vi.fn().mockResolvedValue({
      jobs: failedJobs.map((job) =>
        typeof job === "string"
          ? {
              id: job,
              error: "Provider timed out",
              canonicalUrl: null,
              finishedAt: null,
            }
          : { canonicalUrl: null, ...job },
      ),
      nextCursor: null,
    }),
    retryJob: vi.fn().mockResolvedValue("retried"),
    getJob: vi.fn().mockResolvedValue({
      status: "completed",
      writtenLinks: [],
      isPartial: false,
      isEmptyRead: false,
    }),
    readJobRequest: vi.fn().mockResolvedValue(null),
    articleEvidence: vi.fn().mockResolvedValue({
      points: [],
      figuresWithoutPoint: [],
      figuresInCurrency: [],
    }),
    marketRelations: vi.fn().mockResolvedValue(new Map()),
    listedCompaniesAmong: vi.fn().mockResolvedValue(new Set()),
    listedCompanyIrisByTicker: vi.fn().mockResolvedValue(
      new Map([
        ["ZZAB", ZZAB_IRI],
        ["ZZAC", ZZAC_IRI],
      ]),
    ),
  };
  const fetchBodies = vi.fn().mockResolvedValue(fetchResult);
  const createIngestionClient = vi.fn().mockReturnValue(organon);
  const deps: RunDependencies = {
    createDataApi: (() =>
      dataApi) as unknown as RunDependencies["createDataApi"],
    createIngestionClient:
      createIngestionClient as unknown as RunDependencies["createIngestionClient"],
    fetchBodies: fetchBodies as unknown as RunDependencies["fetchBodies"],
    now: () => NOW,
  };

  return { dataApi, organon, fetchBodies, createIngestionClient, deps };
};

const config = (overrides: Record<string, unknown> = {}) =>
  ConfigSchema.parse({
    organonUrl: "https://organon.example",
    organonApiKey: "ingestion_key",
    sendFrom: "2026-11-10T00:00:00.000Z",
    ...overrides,
  });

const runWith = (
  deps: RunDependencies,
  overrides: Record<string, unknown> = {},
  input: { limit?: number } = {},
) =>
  createRunHandler(deps)({
    input,
    config: config(overrides),
    token: "Bearer invocation",
  });

describe("knowledge-ingestion run", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends each article as one job for every ticker it is placed for, with the tickers as facts and not in the text the model reads, and records the send", async () => {
    const { deps, dataApi, organon } = setup({
      candidates: [candidate({ tickers: [ZZAB, ZZAC] })],
    });

    const result = await runWith(deps);

    expect(result).toMatchObject({
      success: true,
      message: "Sent 1 of 1 articles to the knowledge graph",
      details: { candidates: 1, sent: 1, failed: 0 },
    });
    const request = organon.startIngestion.mock.calls[0]?.[0];
    expect(request.content).not.toContain("Placed for");
    expect(request.metadata).toContainEqual({
      predicate: "http://purl.org/dc/terms/publisher",
      iri: PUBLISHER_IRI,
    });
    expect(
      request.metadata.filter(
        (fact: { predicate: string }) => fact.predicate === PLACED_FOR,
      ),
    ).toEqual([
      { predicate: PLACED_FOR, iri: ZZAB_IRI },
      { predicate: PLACED_FOR, iri: ZZAC_IRI },
    ]);
    expect(dataApi.organonIngestionSends.create).toHaveBeenCalledWith([
      {
        canonicalUrl: "https://news.example.co.id/news/contoh-dua",
        tickerSymbols: ["ZZAB", "ZZAC"],
        organonJobId: "job-1",
        sentAt: NOW.toISOString(),
      },
    ]);
  });

  it("uses the agent's ORGANON_API_URL when the config leaves the URL unset", async () => {
    const { deps, createIngestionClient } = setup({
      candidates: [candidate({ tickers: [ZZAB] })],
    });

    await runWith(
      { ...deps, organonApiUrl: "https://graph.example.test" },
      { organonUrl: undefined },
    );

    expect(createIngestionClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "https://graph.example.test" }),
    );
  });

  it("prefers the config URL over the agent's env", async () => {
    const { deps, createIngestionClient } = setup({
      candidates: [candidate({ tickers: [ZZAB] })],
    });

    await runWith(
      { ...deps, organonApiUrl: "https://env.example.test" },
      { organonUrl: "https://config.example.test" },
    );

    expect(createIngestionClient).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: "https://config.example.test" }),
    );
  });

  it("uses the agent's ORGANON_API_KEY when the config leaves the key unset", async () => {
    const { deps, createIngestionClient } = setup({
      candidates: [candidate({ tickers: [ZZAB] })],
    });

    await runWith(
      { ...deps, organonApiKey: "env_key" },
      { organonApiKey: undefined },
    );

    expect(createIngestionClient).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: "env_key" }),
    );
  });

  it("prefers the config key over the agent's env", async () => {
    const { deps, createIngestionClient } = setup({
      candidates: [candidate({ tickers: [ZZAB] })],
    });

    await runWith(
      { ...deps, organonApiKey: "env_key" },
      { organonApiKey: "config_key" },
    );

    expect(createIngestionClient).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: "config_key" }),
    );
  });

  it("asks for nothing and sends nothing when neither the config nor the env gives a key", async () => {
    const { deps, dataApi, organon } = setup({
      candidates: [candidate({ tickers: [ZZAB] })],
    });

    const result = await runWith(
      { ...deps, organonApiKey: " " },
      { organonApiKey: undefined },
    );

    expect(result).toMatchObject({ success: false });
    expect(dataApi.organonIngestionCandidates.get).not.toHaveBeenCalled();
    expect(organon.startIngestion).not.toHaveBeenCalled();
  });

  it("asks for nothing and sends nothing when neither the config nor the env gives a URL", async () => {
    const { deps, dataApi, organon } = setup({
      candidates: [candidate({ tickers: [ZZAB] })],
    });

    const result = await runWith(
      { ...deps, organonApiUrl: " " },
      { organonUrl: undefined },
    );

    expect(result).toMatchObject({ success: false });
    expect(dataApi.organonIngestionCandidates.get).not.toHaveBeenCalled();
    expect(organon.startIngestion).not.toHaveBeenCalled();
  });

  it("looks up the listed companies once for every ticker the run's articles are placed for", async () => {
    const { deps, organon } = setup({
      candidates: [
        candidate({ tickers: [ZZAB, ZZAC] }),
        candidate({
          canonicalUrl: "https://news.example.co.id/news/contoh-satu",
          tickers: [ZZAC],
        }),
      ],
    });

    await runWith(deps);

    expect(organon.listedCompanyIrisByTicker).toHaveBeenCalledTimes(1);
    expect(organon.listedCompanyIrisByTicker).toHaveBeenCalledWith([
      "ZZAB",
      "ZZAC",
    ]);
  });

  it("sends an article without a placed ticker the graph has no listed company for, and reports that ticker", async () => {
    const { deps, organon } = setup({
      candidates: [candidate({ tickers: [ZZAB, ZZAC] })],
    });
    organon.listedCompanyIrisByTicker.mockResolvedValue(
      new Map([["ZZAB", ZZAB_IRI]]),
    );

    const result = await runWith(deps);

    expect(result).toMatchObject({
      success: true,
      details: { sent: 1, unknownTickers: ["ZZAC"] },
    });
    const request = organon.startIngestion.mock.calls[0]?.[0];
    expect(
      request.metadata.filter(
        (fact: { predicate: string }) => fact.predicate === PLACED_FOR,
      ),
    ).toEqual([{ predicate: PLACED_FOR, iri: ZZAB_IRI }]);
    expect(request.content).not.toContain("Placed for");
  });

  it("fetches and sends nothing when the listed company lookup fails, so no point is read without its tickers", async () => {
    const { deps, organon, fetchBodies, dataApi } = setup({
      candidates: [candidate({ content: null })],
    });
    organon.listedCompanyIrisByTicker.mockRejectedValue(
      new Error("Organon answered 503 to a SPARQL query"),
    );

    const result = await runWith(deps);

    expect(result).toEqual({
      success: false,
      message:
        "Sent none of 1 articles to the knowledge graph: the listed company lookup failed",
      details: {
        candidates: 1,
        sent: 0,
        tickerLookupError: "Organon answered 503 to a SPARQL query",
      },
    });
    expect(fetchBodies).not.toHaveBeenCalled();
    expect(organon.startIngestion).not.toHaveBeenCalled();
    expect(dataApi.organonIngestionSends.create).not.toHaveBeenCalled();
  });

  it("asks for candidates since the cutover, in UTC, no more than the run allows", async () => {
    const { deps, dataApi } = setup({ candidates: [] });

    await runWith(
      deps,
      {
        sendFrom: "2026-11-10T07:00:00+07:00",
        maxSendsPerRun: 50,
        lookbackDays: 3,
      },
      { limit: 80 },
    );

    expect(dataApi.organonIngestionCandidates.get).toHaveBeenCalledWith({
      sendFrom: "2026-11-10T00:00:00.000Z",
      lookbackDays: 3,
      take: 50,
    });
  });

  it("fetches a missing body first and sends what came back", async () => {
    const fetchResult = emptyFetchResult();
    fetchResult.fetchedContentById.set("ds-2", {
      content: "Fetched body.",
      fetchProvider: "serper",
    });
    fetchResult.counters.attempted = 2;
    const { deps, organon, fetchBodies } = setup({
      candidates: [
        candidate({
          canonicalUrl: "https://media.example.com/read/a",
          dataSourceId: "ds-2",
          content: null,
        }),
        candidate({
          canonicalUrl: "https://media.example.com/read/b",
          dataSourceId: "ds-3",
          content: null,
        }),
      ],
      fetchResult,
    });

    const result = await runWith(deps);

    expect(fetchBodies).toHaveBeenCalledTimes(1);
    expect(organon.startIngestion).toHaveBeenCalledTimes(1);
    expect(organon.startIngestion.mock.calls[0]?.[0].content).toContain(
      "Fetched body.",
    );
    expect(result.details).toMatchObject({
      fetchAttempted: 2,
      fetched: 1,
      noBody: 1,
      sent: 1,
    });
  });

  it("never fetches or sends an article from an excluded host", async () => {
    const { deps, organon, fetchBodies } = setup({
      candidates: [
        candidate({
          url: "https://news.google.com/rss/articles/CBMiabc?oc=5",
          content: null,
        }),
      ],
    });

    const result = await runWith(deps);

    expect(fetchBodies).not.toHaveBeenCalled();
    expect(organon.startIngestion).not.toHaveBeenCalled();
    expect(result.details).toMatchObject({ excludedHost: 1, noBody: 0 });
  });

  it("creates a missing publisher once and reuses it for the run", async () => {
    const { deps, organon } = setup({
      candidates: [
        candidate({ canonicalUrl: "https://news.example.co.id/news/a" }),
        candidate({ canonicalUrl: "https://news.example.co.id/news/b" }),
      ],
      publisherIri: null,
    });

    const result = await runWith(deps);

    expect(organon.findPublisherIri).toHaveBeenCalledTimes(1);
    expect(organon.createPublisher).toHaveBeenCalledWith({
      registrableDomain: "example.co.id",
      label: "example.co.id",
    });
    expect(organon.createPublisher).toHaveBeenCalledTimes(1);
    expect(result.details).toMatchObject({ sent: 2, publishersCreated: 1 });
  });

  it("sends without a publisher when its lookup fails", async () => {
    const { deps, organon } = setup({ candidates: [candidate()] });
    organon.findPublisherIri.mockRejectedValue(new Error("SPARQL timed out"));

    const result = await runWith(deps);

    expect(result.details).toMatchObject({ sent: 1, publisherFailures: 1 });
    const metadata = organon.startIngestion.mock.calls[0]?.[0].metadata;
    expect(
      metadata.some(
        (fact: { predicate: string }) =>
          fact.predicate === "http://purl.org/dc/terms/publisher",
      ),
    ).toBe(false);
  });

  it("reports a failed send and still sends the rest", async () => {
    const { deps, organon, dataApi } = setup({
      candidates: [
        candidate({ canonicalUrl: "https://news.example.co.id/news/a" }),
        candidate({ canonicalUrl: "https://news.example.co.id/news/b" }),
      ],
    });
    organon.startIngestion
      .mockRejectedValueOnce(
        new Error("Organon answered 422 to an ingestion job"),
      )
      .mockResolvedValueOnce({ jobId: "job-2" });

    const result = await runWith(deps, { concurrency: 1 });

    expect(result).toMatchObject({
      success: true,
      details: {
        sent: 1,
        failed: 1,
        failures: [
          {
            canonicalUrl: "https://news.example.co.id/news/a",
            message: "Organon answered 422 to an ingestion job",
          },
        ],
      },
    });
    expect(dataApi.organonIngestionSends.create).toHaveBeenCalledTimes(1);
  });

  it("fails the run when every send fails", async () => {
    const { deps, organon } = setup({ candidates: [candidate()] });
    organon.startIngestion.mockRejectedValue(new Error("connect ECONNREFUSED"));

    const result = await runWith(deps);

    expect(result).toMatchObject({
      success: false,
      message: "Sent 0 of 1 articles to the knowledge graph: every send failed",
    });
  });

  it("retries the failed jobs it could claim, once each", async () => {
    const { deps, organon, dataApi } = setup({
      candidates: [],
      failedJobs: ["job-old-1", "job-old-2"],
      claimedJobIds: ["job-old-1"],
    });

    const result = await runWith(deps);

    expect(dataApi.organonIngestionRetries.create).toHaveBeenCalledWith({
      organonJobIds: ["job-old-1", "job-old-2"],
    });
    expect(organon.retryJob).toHaveBeenCalledTimes(1);
    expect(organon.retryJob).toHaveBeenCalledWith("job-old-1");
    expect(result.details).toMatchObject({
      sweep: {
        failedJobs: 2,
        failedSinceRunStarted: 0,
        claimed: 1,
        retried: 1,
        notRetryable: 0,
      },
    });
  });

  it("reports this run's own failed jobs and leaves them for the next night's sweep", async () => {
    const creditsError =
      "The provider refused the request: This request would exceed your available credits.";
    const { deps, organon, dataApi } = setup({
      candidates: [candidate()],
      failedJobs: [
        {
          id: "job-1",
          error: creditsError,
          finishedAt: "2026-11-17T03:00:05.000Z",
        },
        {
          id: "job-hand-retry",
          error: creditsError,
          finishedAt: "2026-11-17T03:00:06.000Z",
        },
        {
          id: "job-last-night",
          error: "Provider timed out",
          finishedAt: "2026-11-16T03:00:40.000Z",
        },
      ],
      claimedJobIds: ["job-last-night"],
    });

    const result = await runWith(deps);

    expect(dataApi.organonIngestionRetries.create).toHaveBeenCalledWith({
      organonJobIds: ["job-last-night"],
    });
    expect(organon.retryJob).toHaveBeenCalledTimes(1);
    expect(result.details).toMatchObject({
      sent: 1,
      failed: 0,
      jobsFailed: 1,
      jobFailures: [
        {
          canonicalUrl: "https://news.example.co.id/news/contoh-dua",
          error: creditsError,
        },
      ],
      sweep: { failedJobs: 3, failedSinceRunStarted: 2, claimed: 1 },
    });
  });

  it("keeps the run going when the sweep fails", async () => {
    const { deps, organon } = setup({ candidates: [candidate()] });
    organon.listFailedJobs.mockRejectedValue(new Error("Organon answered 500"));

    const result = await runWith(deps);

    expect(result).toMatchObject({
      success: true,
      details: {
        sent: 1,
        jobsFailed: null,
        jobFailures: [],
        sweep: { error: "Organon answered 500" },
      },
    });
  });

  it("only reports what it would send on a dry run", async () => {
    const { deps, createIngestionClient, fetchBodies, dataApi } = setup({
      candidates: [candidate({ sentTickerSymbols: ["ZZAC"] })],
    });

    const result = await runWith(deps, { dryRun: true });

    expect(result).toEqual({
      success: true,
      message: "Dry run: 1 articles would be sent",
      details: {
        dryRun: true,
        candidates: [
          {
            canonicalUrl: "https://news.example.co.id/news/contoh-dua",
            tickers: ["ZZAB"],
            sentTickerSymbols: ["ZZAC"],
            hasBody: true,
          },
        ],
      },
    });
    expect(createIngestionClient).not.toHaveBeenCalled();
    expect(fetchBodies).not.toHaveBeenCalled();
    expect(dataApi.organonIngestionSends.create).not.toHaveBeenCalled();
  });

  it("checks what Organon added for the unchecked articles sent in the three days before this run", async () => {
    const { deps, dataApi, organon } = setup({ candidates: [] });
    dataApi.organonIngestionSends.get.mockResolvedValue({
      sends: [
        {
          canonicalUrl: "https://news.example.co.id/news/contoh-dua",
          tickerSymbols: ["ZZAB"],
          organonJobId: "job-earlier",
          sentAt: "2026-11-16T03:05:00.000Z",
          title: "Contoh Dua buka gerai baru",
          description: null,
          content: "Isi artikel.",
        },
      ],
    });

    const result = await runWith(deps);

    expect(dataApi.organonIngestionSends.get).toHaveBeenCalledWith({
      sentAfter: "2026-11-14T03:00:00.000Z",
      sentBefore: NOW.toISOString(),
      take: 200,
      unchecked: true,
    });
    expect(organon.getJob).toHaveBeenCalledWith("job-earlier");
    expect(dataApi.organonIngestionEvidenceChecks.create).toHaveBeenCalledWith({
      organonJobIds: ["job-earlier"],
    });
    expect(result).toMatchObject({
      success: true,
      details: {
        evidence: {
          sends: 1,
          checked: 1,
          marked: 1,
          withoutPoints: { count: 1 },
        },
        emptyReadRetries: { claimed: 0, resent: 0, failed: 0 },
      },
    });
  });

  it("sends an article whose earlier job read nothing again, once, with the request that job had", async () => {
    const { deps, dataApi, organon } = setup({ candidates: [] });
    const earlierRequest = {
      title: "Contoh Dua buka gerai baru",
      content: "# Contoh Dua buka gerai baru",
      sourceClassIri: "https://mediapulse.hyperjump.tech/ontology#DataSource",
      classIris: ["https://mediapulse.hyperjump.tech/ontology#ArticlePoint"],
      metadata: [],
    };
    dataApi.organonIngestionSends.get.mockResolvedValue({
      sends: [
        {
          canonicalUrl: "https://news.example.co.id/news/contoh-dua",
          tickerSymbols: ["ZZAB"],
          organonJobId: "job-empty",
          sentAt: "2026-11-16T03:05:00.000Z",
          title: "Contoh Dua buka gerai baru",
          description: null,
          content: "Isi artikel.",
        },
      ],
    });
    organon.getJob.mockResolvedValue({
      status: "completed",
      writtenLinks: [],
      isPartial: false,
      isEmptyRead: true,
    });
    organon.readJobRequest.mockResolvedValue(earlierRequest);

    const result = await runWith(deps);

    expect(
      dataApi.organonIngestionEmptyReadRetries.create,
    ).toHaveBeenCalledWith({ organonJobIds: ["job-empty"] });
    expect(organon.readJobRequest).toHaveBeenCalledWith("job-empty");
    expect(organon.startIngestion).toHaveBeenCalledWith(earlierRequest);
    expect(organon.articleEvidence).not.toHaveBeenCalled();
    expect(dataApi.organonIngestionSends.create).toHaveBeenCalledWith([
      {
        canonicalUrl: "https://news.example.co.id/news/contoh-dua",
        tickerSymbols: ["ZZAB"],
        organonJobId: "job-1",
        sentAt: NOW.toISOString(),
      },
    ]);
    expect(result).toMatchObject({
      success: true,
      details: {
        sent: 0,
        evidence: { sends: 1, checked: 0, emptyReads: { count: 1 } },
        emptyReadRetries: { claimed: 1, resent: 1, failed: 0 },
      },
    });
  });

  it("skips the evidence check when it is turned off", async () => {
    const { deps, dataApi } = setup({ candidates: [] });

    const result = await runWith(deps, { evidenceCheck: { enabled: false } });

    expect(dataApi.organonIngestionSends.get).not.toHaveBeenCalled();
    expect(result.details).toMatchObject({
      evidence: null,
      emptyReadRetries: null,
    });
  });

  it("still succeeds when the evidence check itself fails", async () => {
    const { deps, dataApi } = setup({ candidates: [candidate()] });
    dataApi.organonIngestionSends.get.mockRejectedValue(
      new Error("agent-data-api unavailable"),
    );

    const result = await runWith(deps);

    expect(result).toMatchObject({
      success: true,
      details: { sent: 1, evidence: { error: "agent-data-api unavailable" } },
    });
  });
});
