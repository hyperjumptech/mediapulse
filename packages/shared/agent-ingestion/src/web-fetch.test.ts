/** @vitest-environment node */

import { afterEach, describe, expect, it, vi } from "vitest";
import type got from "got";

vi.mock("@workspace/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import type { WebFetchOutcome, WebSearchResult } from "./web-fetch";
import { performWebFetch } from "./web-fetch";

const serperProviderConfig = {
  type: "serper" as const,
  baseUrl: "https://scrape.serper.dev",
  authentication: {
    type: "none" as const,
    apiKey: "serper-key",
    headerName: "X-API-KEY",
  },
  rateLimit: { requests: 2, perSeconds: 1 },
  concurrency: 4,
};

const serperBackupProviderConfig = {
  ...serperProviderConfig,
  baseUrl: "https://scrape-backup.example.test",
  authentication: {
    ...serperProviderConfig.authentication,
    apiKey: "serper-backup-key",
  },
};

const serperThirdProviderConfig = {
  ...serperProviderConfig,
  baseUrl: "https://scrape-third.example.test",
  authentication: {
    ...serperProviderConfig.authentication,
    apiKey: "serper-third-key",
  },
};

/** Builds a got POST response stub with HTTP status metadata. */
const mockGotPostResponse = (jsonValue: unknown, statusCode = 200) => ({
  statusCode,
  body: JSON.stringify(jsonValue),
});

const baseSearchResult: WebSearchResult = {
  url: "http://example.com",
  title: "Snippet title",
  content: "Snippet",
  tickerId: "ticker-1",
  searchQueryId: "q1",
  searchQueryText: "query",
  serpIndex: 0,
};

describe("performWebFetch", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("calls Serper and returns enriched pages", async () => {
    // Setup
    const postMock = vi.fn().mockReturnValue(
      mockGotPostResponse({
        text: "Full content",
        metadata: { title: "Title" },
      }),
    );

    const fakeGot = { post: postMock } as unknown as typeof got;

    // Act
    const result = await performWebFetch([baseSearchResult], {
      config: { providers: [serperProviderConfig] },
      gotClient: fakeGot,
    });

    // Assert
    expect(postMock).toHaveBeenCalledWith(
      "https://scrape.serper.dev",
      expect.objectContaining({
        json: { url: "http://example.com" },
        headers: expect.objectContaining({
          "X-API-KEY": "serper-key",
        }),
      }),
    );
    expect(result).toHaveLength(1);
    expect(result[0]?.success).toMatchObject({
      url: "http://example.com",
      title: "Title",
      content: "Full content",
      tickerId: "ticker-1",
      searchQueryId: "q1",
      searchQueryText: "query",
      provider: "serper",
    });
    expect(result[0]?.failures).toEqual([]);
  });

  it("returns failures when Serper returns invalid response shape", async () => {
    // Setup
    const postMock = vi.fn().mockReturnValue(
      mockGotPostResponse({
        text: 42,
      }),
    );
    const fakeGot = { post: postMock } as unknown as typeof got;

    // Act
    const result = await performWebFetch([baseSearchResult], {
      config: { providers: [serperProviderConfig] },
      gotClient: fakeGot,
    });

    // Assert
    expect(result).toHaveLength(1);
    expect(result[0]?.success).toBeNull();
    expect(result[0]?.failures).toEqual([
      expect.objectContaining({
        url: "http://example.com",
        queryId: "q1",
        tickerId: "ticker-1",
        provider: "serper",
        errorCategory: "provider_schema_error",
      }),
    ]);
  });

  it("falls back to the next provider when the primary provider fails", async () => {
    // Setup
    const postMock = vi
      .fn()
      .mockReturnValueOnce(
        mockGotPostResponse({
          text: 42,
        }),
      )
      .mockReturnValueOnce(
        mockGotPostResponse({
          text: "Backup body",
          metadata: { title: "Backup title" },
        }),
      );
    const fakeGot = { post: postMock } as unknown as typeof got;

    // Act
    const result = await performWebFetch([baseSearchResult], {
      config: {
        providers: [serperProviderConfig, serperBackupProviderConfig],
      },
      gotClient: fakeGot,
    });

    // Assert
    expect(postMock).toHaveBeenCalledTimes(2);
    expect(postMock.mock.calls[1]?.[0]).toBe(
      "https://scrape-backup.example.test",
    );
    expect(result[0]?.success).toMatchObject({
      provider: "serper",
      title: "Backup title",
      content: "Backup body",
    });
    expect(result[0]?.failures).toEqual([
      expect.objectContaining({ provider: "serper" }),
    ]);
  });

  it("records one failure per provider when the entire chain fails", async () => {
    // Setup
    const postMock = vi.fn().mockReturnValue(
      mockGotPostResponse({
        text: 42,
      }),
    );
    const fakeGot = { post: postMock } as unknown as typeof got;

    // Act
    const result = await performWebFetch([baseSearchResult], {
      config: {
        providers: [
          serperProviderConfig,
          serperBackupProviderConfig,
          serperThirdProviderConfig,
        ],
      },
      gotClient: fakeGot,
    });

    // Assert
    expect(result[0]?.success).toBeNull();
    expect(result[0]?.failures).toHaveLength(3);
    expect(postMock.mock.calls.map((call) => call[0])).toEqual([
      "https://scrape.serper.dev",
      "https://scrape-backup.example.test",
      "https://scrape-third.example.test",
    ]);
  });

  it("short-circuits remaining providers after the first success", async () => {
    // Setup
    const postMock = vi
      .fn()
      .mockReturnValueOnce(
        mockGotPostResponse({
          text: "Full content",
          metadata: { title: "Title" },
        }),
      )
      .mockReturnValue(
        mockGotPostResponse({
          text: "Should not be used",
        }),
      );
    const fakeGot = { post: postMock } as unknown as typeof got;

    // Act
    await performWebFetch([baseSearchResult], {
      config: {
        providers: [
          serperProviderConfig,
          serperBackupProviderConfig,
          serperThirdProviderConfig,
        ],
      },
      gotClient: fakeGot,
    });

    // Assert
    expect(postMock).toHaveBeenCalledTimes(1);
  });

  it("rotates the starting provider per URL via round-robin", async () => {
    // Setup
    const acquireCounts = { primary: 0, backup: 0 };
    const postMock = vi.fn().mockImplementation((url: string) => {
      if (url === serperProviderConfig.baseUrl) {
        acquireCounts.primary += 1;
        return mockGotPostResponse({ text: 42 });
      }
      acquireCounts.backup += 1;
      return mockGotPostResponse({
        text: "Recovered",
      });
    });
    const fakeGot = { post: postMock } as unknown as typeof got;

    // Act
    await performWebFetch([baseSearchResult, baseSearchResult], {
      config: {
        providers: [
          {
            ...serperProviderConfig,
            rateLimit: { requests: 1, perSeconds: 1 },
          },
          {
            ...serperBackupProviderConfig,
            rateLimit: { requests: 1, perSeconds: 1 },
          },
        ],
      },
      gotClient: fakeGot,
    });

    // Assert — URL 0 starts at the primary (fails, falls back to the backup); URL 1
    // starts at the backup (succeeds immediately), so the primary is hit once.
    expect(acquireCounts.primary).toBe(1);
    expect(acquireCounts.backup).toBe(2);
  });

  it("streams each fetch outcome through onOutcome as it resolves", async () => {
    // Setup
    const postMock = vi.fn().mockReturnValue(
      mockGotPostResponse({
        text: "Full content",
        metadata: { title: "Title" },
      }),
    );
    const fakeGot = { post: postMock } as unknown as typeof got;
    const streamed: WebFetchOutcome[] = [];

    // Act
    const result = await performWebFetch(
      [
        { ...baseSearchResult, searchQueryId: "q1" },
        { ...baseSearchResult, searchQueryId: "q2" },
      ],
      {
        config: { providers: [serperProviderConfig] },
        gotClient: fakeGot,
        onOutcome: (outcome) => {
          streamed.push(outcome);
        },
      },
    );

    // Assert — the hook fires once per URL with each resolved outcome
    expect(streamed).toHaveLength(2);
    expect(
      streamed.map((outcome) => outcome.success?.searchQueryId).sort(),
    ).toEqual(["q1", "q2"]);
    expect(result).toHaveLength(2);
  });

  it("skips remaining URLs once the wall-clock deadline has passed", async () => {
    // Setup
    const postMock = vi.fn();
    const warnMock = vi.fn();
    const fakeGot = { post: postMock } as unknown as typeof got;

    // Act — a deadline already in the past skips every URL
    const result = await performWebFetch([baseSearchResult, baseSearchResult], {
      config: { providers: [serperProviderConfig] },
      gotClient: fakeGot,
      logger: { info: vi.fn(), warn: warnMock },
      deadlineEpochMs: Date.now() - 1,
    });

    // Assert
    expect(postMock).not.toHaveBeenCalled();
    expect(result).toHaveLength(2);
    expect(
      result.every(
        (outcome) => outcome.success === null && outcome.failures.length === 0,
      ),
    ).toBe(true);
    expect(warnMock).toHaveBeenCalledWith(
      expect.objectContaining({ skippedAfterDeadline: 2 }),
      "web fetch: wall-clock deadline reached, skipped remaining URLs",
    );
  });

  it("abandons a provider that hangs past the hard per-attempt timeout", async () => {
    // Setup — a provider that ignores the abort signal and never resolves
    vi.useFakeTimers();
    const postMock = vi.fn().mockReturnValue(new Promise(() => {}));
    const fakeGot = { post: postMock } as unknown as typeof got;
    const hangingConfig = { ...serperProviderConfig, timeoutMs: 10 };

    // Act — advance past the hard ceiling (timeoutMs + buffer) so the race aborts
    const pending = performWebFetch([baseSearchResult], {
      config: { providers: [hangingConfig] },
      gotClient: fakeGot,
    });
    await vi.advanceTimersByTimeAsync(10 + 5_000);
    const result = await pending;

    vi.useRealTimers();

    // Assert
    expect(result[0]?.success).toBeNull();
    expect(result[0]?.failures).toEqual([
      expect.objectContaining({
        provider: "serper",
        errorCategory: "internal_processing_error",
      }),
    ]);
  });

  it("logs a warning with a truncated URL when fetch fails and the URL is very long", async () => {
    // Setup
    const warnMock = vi.fn();
    const infoMock = vi.fn();
    const postMock = vi.fn().mockReturnValue(
      mockGotPostResponse({
        text: 42,
      }),
    );
    const fakeGot = { post: postMock } as unknown as typeof got;
    const longPath = "a".repeat(130);
    const longUrl = `https://example.com/${longPath}`;

    // Act
    await performWebFetch([{ ...baseSearchResult, url: longUrl }], {
      config: { providers: [serperProviderConfig] },
      gotClient: fakeGot,
      logger: { info: infoMock, warn: warnMock },
    });

    // Assert
    expect(warnMock).toHaveBeenCalledWith(
      expect.objectContaining({
        searchQueryId: "q1",
        url: `${longUrl.slice(0, 120)}…`,
        provider: "serper",
        errorCategory: "provider_schema_error",
      }),
      "web fetch: provider failed",
    );
  });
});
