import { describe, expect, it, vi } from "vitest";

import type { WebFetchOutcome, WebSearchResult } from "./web-fetch";
import {
  extendsPage,
  replacePagesWithWholeArticles,
} from "./whole-article-fetch";

const ARTICLE_URL =
  "https://teknologi.bisnis.com/read/20260825/101/1/contoh-laba-semester";

const PAGE_ONE =
  "Contoh Laba Semester\n\nPendapatan perseroan mencapai Rp1,77 triliun pada semester I/2026.";

const WHOLE_ARTICLE = `${PAGE_ONE}\n\nManajemen menargetkan kapasitas baru pada akhir tahun.`;

const inputFor = (url: string): WebSearchResult => ({
  url,
  title: "Contoh Laba Semester",
  content: "",
  tickerId: "ticker-1",
  searchQueryId: "",
  searchQueryText: "",
  serpIndex: 0,
});

const fetched = (url: string, content: string): WebFetchOutcome => ({
  success: { ...inputFor(url), content, provider: "serper" },
  failures: [],
});

const failed: WebFetchOutcome = { success: null, failures: [] };

describe("extendsPage", () => {
  it("accepts a longer text that contains the page", () => {
    // Assert
    expect(extendsPage(PAGE_ONE, WHOLE_ARTICLE)).toBe(true);
  });

  it("rejects the same text, an unrelated longer text and an empty page", () => {
    // Assert
    expect(extendsPage(PAGE_ONE, PAGE_ONE)).toBe(false);
    expect(extendsPage(PAGE_ONE, "Berita terbaru hari ini. ".repeat(20))).toBe(
      false,
    );
    expect(extendsPage("", WHOLE_ARTICLE)).toBe(false);
  });

  it("rejects a longer text that shares only the site footer", () => {
    // Arrange
    const footer =
      "Simak berita lainnya dan ikuti kanal kami untuk kabar terbaru setiap hari.";

    // Assert
    expect(
      extendsPage(
        `${PAGE_ONE}\n\nPertumbuhan ditopang pelanggan korporasi baru.\n\n${footer}`,
        `${"Artikel lain membahas hal yang berbeda sama sekali. ".repeat(10)}${footer}`,
      ),
    ).toBe(false);
  });

  it("accepts the whole article when the page was scraped onto one line", () => {
    // Arrange
    const oneLine =
      "Pendapatan perseroan mencapai Rp1,77 triliun pada semester I/2026. Pertumbuhan ditopang pelanggan korporasi baru. Laba bersih naik dibandingkan tahun lalu.";

    // Assert
    expect(
      extendsPage(
        `${oneLine} Halaman 1 dari 2.`,
        `${oneLine} Manajemen menargetkan kapasitas baru pada akhir tahun.`,
      ),
    ).toBe(true);
  });
});

describe("replacePagesWithWholeArticles", () => {
  it("replaces the content of a page and keeps its URL", async () => {
    // Arrange
    const fetchPages = vi
      .fn()
      .mockResolvedValue([fetched(`${ARTICLE_URL}/All`, WHOLE_ARTICLE)]);

    // Act
    const result = await replacePagesWithWholeArticles(
      [inputFor("https://news.example.id/a"), inputFor(ARTICLE_URL)],
      [
        fetched("https://news.example.id/a", "Isi lain"),
        fetched(ARTICLE_URL, PAGE_ONE),
      ],
      fetchPages,
      () => true,
    );

    // Assert
    expect(fetchPages).toHaveBeenCalledExactlyOnceWith([
      inputFor(`${ARTICLE_URL}/All`),
    ]);
    expect(result.replacedCount).toBe(1);
    expect(result.outcomes[0]?.success?.content).toBe("Isi lain");
    expect(result.outcomes[1]?.success?.url).toBe(ARTICLE_URL);
    expect(result.outcomes[1]?.success?.content).toBe(WHOLE_ARTICLE);
  });

  it("keeps the page when the whole-article fetch fails", async () => {
    // Act
    const result = await replacePagesWithWholeArticles(
      [inputFor(ARTICLE_URL)],
      [fetched(ARTICLE_URL, PAGE_ONE)],
      () => Promise.resolve([failed]),
      () => true,
    );

    // Assert
    expect(result.replacedCount).toBe(0);
    expect(result.outcomes).toEqual([fetched(ARTICLE_URL, PAGE_ONE)]);
  });

  it("keeps the page when the whole article is not usable", async () => {
    // Act
    const result = await replacePagesWithWholeArticles(
      [inputFor(ARTICLE_URL)],
      [fetched(ARTICLE_URL, PAGE_ONE)],
      () => Promise.resolve([fetched(`${ARTICLE_URL}/All`, WHOLE_ARTICLE)]),
      () => false,
    );

    // Assert
    expect(result.outcomes).toEqual([fetched(ARTICLE_URL, PAGE_ONE)]);
  });

  it("does not fetch the whole article when the page itself failed", async () => {
    // Arrange
    const fetchPages = vi.fn();

    // Act
    const result = await replacePagesWithWholeArticles(
      [inputFor(ARTICLE_URL)],
      [failed],
      fetchPages,
      () => true,
    );

    // Assert
    expect(fetchPages).not.toHaveBeenCalled();
    expect(result.outcomes).toEqual([failed]);
  });
});
