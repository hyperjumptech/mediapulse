import { describe, expect, it, vi } from "vitest";

import type { IngestionRequest } from "@mediapulse/knowledge-graph";
import { ORGANON_INGESTION_RETRIES_MAX } from "@workspace/agent-data-api-contract";

import { retryEmptyReads } from "./retry-empty-reads.js";

const NOW = new Date("2026-12-01T03:10:00.000Z");
const MP = "https://mediapulse.hyperjump.tech/ontology#";

const emptyRead = (index: number) => ({
  canonicalUrl: `https://news.example.co.id/news/article-${index}`,
  tickerSymbols: ["ZZAB"],
  organonJobId: `job-${index}`,
});

const requestFor = (jobId: string): IngestionRequest => ({
  title: `Article read by ${jobId}`,
  content: `# Article read by ${jobId}`,
  sourceClassIri: `${MP}DataSource`,
  classIris: [`${MP}ArticlePoint`],
  metadata: [{ predicate: `${MP}canonicalUrl`, value: jobId }],
});

const setup = ({
  claimed,
  requests = new Map<string, IngestionRequest | null>(),
}: {
  claimed: (organonJobIds: string[]) => string[];
  requests?: Map<string, IngestionRequest | null>;
}) => {
  const dataApi = {
    organonIngestionEmptyReadRetries: {
      create: vi
        .fn()
        .mockImplementation(({ organonJobIds }: { organonJobIds: string[] }) =>
          Promise.resolve({ claimedJobIds: claimed(organonJobIds) }),
        ),
    },
    organonIngestionSends: {
      create: vi.fn().mockResolvedValue({ recordedCount: 1 }),
    },
  };
  const organon = {
    readJobRequest: vi
      .fn()
      .mockImplementation(async (jobId: string) =>
        requests.has(jobId) ? requests.get(jobId) : requestFor(jobId),
      ),
    startIngestion: vi
      .fn()
      .mockImplementation(async (request: IngestionRequest) => ({
        jobId: `again-${request.title.split(" ").at(-1)}`,
      })),
  };

  return { dataApi, organon };
};

describe("retryEmptyReads", () => {
  it("claims nothing when no job read nothing", async () => {
    const { dataApi, organon } = setup({ claimed: (ids) => ids });

    const result = await retryEmptyReads({
      organon,
      dataApi: dataApi as never,
      emptyReads: [],
      now: () => NOW,
    });

    expect(result).toEqual({ claimed: 0, resent: 0, failed: 0 });
    expect(
      dataApi.organonIngestionEmptyReadRetries.create,
    ).not.toHaveBeenCalled();
  });

  it("sends each claimed empty read again with the request its job had, and records the new job", async () => {
    const { dataApi, organon } = setup({ claimed: (ids) => ids.slice(0, 1) });

    const result = await retryEmptyReads({
      organon,
      dataApi: dataApi as never,
      emptyReads: [emptyRead(1), emptyRead(2)],
      now: () => NOW,
    });

    expect(result).toEqual({ claimed: 1, resent: 1, failed: 0 });
    expect(
      dataApi.organonIngestionEmptyReadRetries.create,
    ).toHaveBeenCalledWith({
      organonJobIds: ["job-1", "job-2"],
    });
    expect(organon.readJobRequest).toHaveBeenCalledWith("job-1");
    expect(organon.startIngestion).toHaveBeenCalledWith(requestFor("job-1"));
    expect(dataApi.organonIngestionSends.create).toHaveBeenCalledWith([
      {
        canonicalUrl: "https://news.example.co.id/news/article-1",
        tickerSymbols: ["ZZAB"],
        organonJobId: "again-job-1",
        sentAt: NOW.toISOString(),
      },
    ]);
  });

  it("counts a job whose text is gone or whose send fails as failed, and keeps going", async () => {
    const { dataApi, organon } = setup({
      claimed: (ids) => ids,
      requests: new Map([["job-1", null]]),
    });
    organon.startIngestion.mockRejectedValueOnce(
      new Error("Organon answered 503 to an ingestion job"),
    );

    const result = await retryEmptyReads({
      organon,
      dataApi: dataApi as never,
      emptyReads: [emptyRead(1), emptyRead(2), emptyRead(3)],
      now: () => NOW,
    });

    expect(result).toEqual({ claimed: 3, resent: 1, failed: 2 });
    expect(dataApi.organonIngestionSends.create).toHaveBeenCalledTimes(1);
  });

  it("claims in batches the data API accepts", async () => {
    const { dataApi, organon } = setup({ claimed: () => [] });

    await retryEmptyReads({
      organon,
      dataApi: dataApi as never,
      emptyReads: Array.from(
        { length: ORGANON_INGESTION_RETRIES_MAX + 1 },
        (_, index) => emptyRead(index),
      ),
      now: () => NOW,
    });

    const batchSizes =
      dataApi.organonIngestionEmptyReadRetries.create.mock.calls.map(
        ([body]) => (body as { organonJobIds: string[] }).organonJobIds.length,
      );
    expect(batchSizes).toEqual([ORGANON_INGESTION_RETRIES_MAX, 1]);
    expect(organon.startIngestion).not.toHaveBeenCalled();
  });
});
