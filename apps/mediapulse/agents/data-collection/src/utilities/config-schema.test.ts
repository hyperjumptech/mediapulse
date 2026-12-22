/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import { ConfigSchema, type ProviderEntry } from "./config-schema";

const apiKeyOf = (entry: ProviderEntry | undefined): string | undefined =>
  entry?.apiKey;

describe("ConfigSchema", () => {
  it("exposes the expected Hermes form sections", () => {
    expect(Object.keys(ConfigSchema.shape)).toEqual([
      "web_search",
      "web_search_locales",
      "collection",
      "publisher_authority",
    ]);
  });

  it("defaults publisher authority to the expanded key and the provider's monthly cadence", () => {
    const parsed = ConfigSchema.parse({});

    expect(parsed.publisher_authority).toEqual({
      apiKey: "{{OPEN_PAGE_RANK_API_KEY}}",
      ttlDays: 30,
    });
  });

  it("parses an empty object into the full recommended config", () => {
    const parsed = ConfigSchema.parse({});

    expect(parsed.web_search.map((entry) => entry.provider)).toEqual([
      "serper",
    ]);
    expect(apiKeyOf(parsed.web_search[0])).toBe("{{SERPER_API_KEY}}");
    expect(parsed.web_search_locales).toEqual([{ gl: "id", hl: "id" }]);
    expect(parsed.collection).toEqual({
      targetSavedSources: 50,
      maxRounds: 3,
      startupJitterMs: 30_000,
    });
  });

  it("preserves Hermes variable placeholders verbatim", () => {
    const parsed = ConfigSchema.parse({});

    expect(apiKeyOf(parsed.web_search[0])).toBe("{{SERPER_API_KEY}}");
  });

  it("keeps other defaults when only one collection field is overridden", () => {
    const parsed = ConfigSchema.parse({
      collection: { maxRounds: 5 },
    });

    expect(parsed.collection.maxRounds).toBe(5);
    expect(parsed.collection.targetSavedSources).toBe(50);
  });

  it("accepts a custom provider pool", () => {
    const parsed = ConfigSchema.parse({
      web_search: [
        { provider: "serper", apiKey: "primary-key" },
        { provider: "serper", apiKey: "backup-key" },
      ],
    });

    expect(parsed.web_search).toEqual([
      { provider: "serper", apiKey: "primary-key" },
      { provider: "serper", apiKey: "backup-key" },
    ]);
  });

  it("rejects empty provider pools", () => {
    expect(() => ConfigSchema.parse({ web_search: [] })).toThrow();
  });

  it("rejects a serper entry without an apiKey", () => {
    expect(() =>
      ConfigSchema.parse({
        web_search: [{ provider: "serper" }],
      }),
    ).toThrow();
  });

  it("rejects unknown providers", () => {
    expect(() =>
      ConfigSchema.parse({
        web_search: [{ provider: "bing", apiKey: "k" }],
      }),
    ).toThrow();
  });

  it("rejects invalid collection values", () => {
    expect(() =>
      ConfigSchema.parse({
        collection: { targetSavedSources: 0 },
      }),
    ).toThrow();
    expect(() =>
      ConfigSchema.parse({
        collection: { maxRounds: 0 },
      }),
    ).toThrow();
  });
});
