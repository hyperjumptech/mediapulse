import { z } from "zod";
import { describe, expect, it } from "vitest";

import {
  expandFetchProviderEntries,
  expandFetchProviderEntry,
  fetchProviderEntrySchema,
} from "./schemas";

describe("fetchProviderEntrySchema", () => {
  it("parses an API-key entry with only provider and apiKey", () => {
    const parsed = fetchProviderEntrySchema.parse({
      provider: "serper",
      apiKey: "{{SERPER_API_KEY}}",
    });

    expect(parsed).toEqual({
      provider: "serper",
      apiKey: "{{SERPER_API_KEY}}",
    });
  });

  it("strips rateLimit and timeoutMs overrides that are no longer configurable", () => {
    const parsed = fetchProviderEntrySchema.parse({
      provider: "serper",
      apiKey: "serper-key",
      rateLimit: { requests: 5, perSeconds: 2 },
      timeoutMs: 15_000,
    });

    expect(parsed).toEqual({
      provider: "serper",
      apiKey: "serper-key",
    });
  });

  it("rejects a misspelled provider name", () => {
    const result = fetchProviderEntrySchema.safeParse({
      provider: "serperr",
      apiKey: "key",
    });

    expect(result.success).toBe(false);
  });

  it("rejects a provider that is no longer supported", () => {
    const result = fetchProviderEntrySchema.safeParse({
      provider: "retired-provider",
      apiKey: "key",
    });

    expect(result.success).toBe(false);
  });

  it("normalizes a stored legacy serper entry", () => {
    const parsed = fetchProviderEntrySchema.parse({
      type: "serper",
      baseUrl: "https://scrape.serper.dev",
      authentication: {
        type: "none",
        apiKey: "{{SERPER_API_KEY}}",
        headerName: "X-API-KEY",
      },
      rateLimit: { requests: 1, perSeconds: 1 },
      concurrency: 1,
      timeoutMs: 45_000,
      retry: { maxAttempts: 1, baseDelayMs: 1000, maxDelayMs: 10_000 },
    });

    expect(parsed).toEqual({
      provider: "serper",
      apiKey: "{{SERPER_API_KEY}}",
    });
  });

  it("parses a mixed array of one legacy and one new entry", () => {
    const parsed = z.array(fetchProviderEntrySchema).parse([
      {
        type: "serper",
        baseUrl: "https://scrape.serper.dev",
        authentication: { type: "none", apiKey: "{{SERPER_API_KEY}}" },
        rateLimit: { requests: 1, perSeconds: 1 },
      },
      { provider: "serper", apiKey: "serper-key" },
    ]);

    expect(parsed).toEqual([
      { provider: "serper", apiKey: "{{SERPER_API_KEY}}" },
      { provider: "serper", apiKey: "serper-key" },
    ]);
  });

  it("rejects a legacy entry whose type is not a known adapter", () => {
    const result = fetchProviderEntrySchema.safeParse({
      type: "serperr",
      baseUrl: "https://scrape.serper.dev",
      authentication: { type: "none", apiKey: "key" },
    });

    expect(result.success).toBe(false);
  });
});

describe("expandFetchProviderEntry", () => {
  it("applies the per-provider base URL and auth header", () => {
    const expanded = expandFetchProviderEntry({
      provider: "serper",
      apiKey: "serper-key",
    });

    expect(expanded).toEqual({
      type: "serper",
      baseUrl: "https://scrape.serper.dev",
      authentication: {
        type: "none",
        headerName: "X-API-KEY",
        apiKey: "serper-key",
      },
      rateLimit: { requests: 2, perSeconds: 1 },
      concurrency: 1,
      timeoutMs: 45_000,
      retry: { maxAttempts: 1, baseDelayMs: 1000, maxDelayMs: 10_000 },
    });
  });

  it("expands an ordered chain in place", () => {
    const expanded = expandFetchProviderEntries([
      { provider: "serper", apiKey: "serper-key" },
      { provider: "serper", apiKey: "serper-backup-key" },
    ]);

    expect(expanded.map((config) => config.authentication.apiKey)).toEqual([
      "serper-key",
      "serper-backup-key",
    ]);
  });
});
