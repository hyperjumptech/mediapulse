/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";

vi.mock("@mediapulse/database", () => ({
  prisma: {},
}));

import {
  persistPageCollectionArticles,
  resolveCuratedSourcesByListingUrls,
} from "./page-collection";

describe("resolveCuratedSourcesByListingUrls", () => {
  it("returns linkType with resolved curated sources", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "11111111-1111-4111-a111-111111111111",
        listingUrl: "https://example.com/news",
        linkType: "listing",
        maxItems: 10,
      },
      {
        id: "22222222-2222-4222-a222-222222222222",
        listingUrl: "https://example.com/article/one",
        linkType: "page",
        maxItems: null,
      },
    ]);

    const result = await resolveCuratedSourcesByListingUrls(
      {
        listingUrls: [
          "https://example.com/news",
          "https://example.com/article/one",
        ],
      },
      { db: { findMany } },
    );

    expect(findMany).toHaveBeenCalledWith({
      where: {
        listingUrl: {
          in: ["https://example.com/news", "https://example.com/article/one"],
        },
        enabled: true,
      },
      select: {
        id: true,
        listingUrl: true,
        linkType: true,
        maxItems: true,
      },
    });
    expect(result).toEqual({
      sources: [
        {
          listingUrl: "https://example.com/news",
          curatedSourceId: "11111111-1111-4111-a111-111111111111",
          linkType: "listing",
          maxItems: 10,
        },
        {
          listingUrl: "https://example.com/article/one",
          curatedSourceId: "22222222-2222-4222-a222-222222222222",
          linkType: "page",
          maxItems: null,
        },
      ],
    });
  });
});

describe("persistPageCollectionArticles", () => {
  it("inserts rows idempotently via dataSource.create", async () => {
    const create = vi
      .fn()
      .mockResolvedValueOnce({ id: "ds-1" })
      .mockResolvedValueOnce({ id: "ds-2" });
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "curated-1",
        listingUrl: "https://example.com/news",
      },
    ]);

    const count = await persistPageCollectionArticles(
      [
        {
          url: "https://example.com/article/1",
          title: "One",
          description: "Feed description one",
          curatedSourceListingUrl: "https://example.com/news",
          tickerId: "33333333-3333-4333-a333-333333333333",
          collectionGateStatus: "passed",
        },
        {
          url: "https://example.com/article/2",
          title: "Two",
          description: "Feed description two",
          curatedSourceListingUrl: "https://example.com/news",
          collectionGateStatus: "passed",
        },
      ],
      { db: { curatedSource: { findMany }, dataSource: { create } } },
    );

    expect(count).toBe(2);
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0]?.[0]?.data).toMatchObject({
      canonicalUrl: "https://example.com/article/1",
      curatedSourceId: "curated-1",
      tickerId: "33333333-3333-4333-a333-333333333333",
      searchQueryId: null,
      description: "Feed description one",
      content: null,
      collectionGateStatus: "passed",
    });
    expect(create.mock.calls[1]?.[0]?.data).toMatchObject({
      canonicalUrl: "https://example.com/article/2",
      tickerId: null,
      searchQueryId: null,
    });
  });

  it("stores one row when two pages of the same article are collected", async () => {
    // Arrange
    const storedUrls = new Set<string>();
    const create = vi.fn(({ data }: { data: { canonicalUrl: string } }) => {
      if (storedUrls.has(data.canonicalUrl)) {
        return Promise.reject(
          Object.assign(new Error("Unique constraint failed"), {
            code: "P2002",
          }),
        );
      }
      storedUrls.add(data.canonicalUrl);

      return Promise.resolve({ id: "ds-1" });
    });
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { id: "curated-1", listingUrl: "https://www.bisnis.com/index" },
      ]);
    const articleUrl =
      "https://teknologi.bisnis.com/read/20260825/101/1/contoh-laba-semester";
    const pageOf = (url: string) => ({
      url,
      title: "Contoh Laba Semester",
      description: "Pendapatan semester I/2026",
      curatedSourceListingUrl: "https://www.bisnis.com/index",
      collectionGateStatus: "passed" as const,
    });

    // Act
    const count = await persistPageCollectionArticles(
      [pageOf(articleUrl), pageOf(`${articleUrl}/2`)],
      { db: { curatedSource: { findMany }, dataSource: { create } } } as never,
    );

    // Assert
    expect(count).toBe(1);
    expect([...storedUrls]).toEqual([articleUrl]);
  });

  it("attributes the registrable domain to the publisher URL when one is given", async () => {
    const create = vi.fn().mockResolvedValue({ id: "ds-1" });
    const findMany = vi.fn().mockResolvedValue([
      {
        id: "curated-1",
        listingUrl:
          "https://aggregator.example.com/rss/search?q=site:example.co.id",
      },
    ]);

    await persistPageCollectionArticles(
      [
        {
          url: "https://aggregator.example.com/rss/articles/CBMirgFBVV95cUxN",
          title: "One",
          description: "Feed description one",
          publisherUrl: "https://www.example.co.id",
          curatedSourceListingUrl:
            "https://aggregator.example.com/rss/search?q=site:example.co.id",
          collectionGateStatus: "passed",
        },
      ],
      { db: { curatedSource: { findMany }, dataSource: { create } } },
    );

    expect(create.mock.calls[0]?.[0]?.data.registrableDomain).toBe(
      "example.co.id",
    );
  });

  it("returns zero for an empty payload", async () => {
    const create = vi.fn();

    const count = await persistPageCollectionArticles([], {
      db: { curatedSource: { findMany: vi.fn() }, dataSource: { create } },
    });

    expect(count).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });
});
