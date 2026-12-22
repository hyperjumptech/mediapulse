/** @vitest-environment node */

import type got from "got";
import { describe, expect, it } from "vitest";

import { createSearchProvider } from "./registry";
import { providerEntrySchema } from "./schemas";
import type { SearchProviderContext } from "./types";

const makeCtx = (body: unknown): SearchProviderContext => ({
  gotClient: {
    post: async () => ({ body: JSON.stringify(body) }),
  } as unknown as typeof got,
  locale: { gl: "id", hl: "id" },
  page: 0,
  timeoutMs: 1000,
  logger: { info: () => {}, warn: () => {} },
});

describe("createSearchProvider", () => {
  it("parses Serper news results", async () => {
    const provider = createSearchProvider({
      provider: "serper",
      apiKey: "k",
    });
    const ctx = makeCtx({
      news: [
        {
          title: "T",
          link: "https://e.com/a",
          snippet: "S",
          date: "2026-06-20",
        },
        { title: "No link" },
      ],
      credits: 2,
    });

    const result = await provider.search("apple", ctx);

    expect(result.hits).toEqual([
      {
        url: "https://e.com/a",
        title: "T",
        snippet: "S",
        publishedAt: "2026-06-20",
      },
    ]);
    expect(result.credits).toBe(2);
  });

  it("rejects an API-key provider without an apiKey", () => {
    expect(() => providerEntrySchema.parse({ provider: "serper" })).toThrow();
  });

  it("strips unknown fields from a provider entry", () => {
    const parsed = providerEntrySchema.parse({
      provider: "serper",
      apiKey: "k",
      baseUrl: "https://nope",
    });

    expect(parsed).not.toHaveProperty("baseUrl");
  });

  it("throws for an unknown provider", () => {
    expect(() =>
      createSearchProvider({
        // @ts-expect-error testing invalid provider
        provider: "bing",
        apiKey: "k",
      }),
    ).toThrow();
  });
});
