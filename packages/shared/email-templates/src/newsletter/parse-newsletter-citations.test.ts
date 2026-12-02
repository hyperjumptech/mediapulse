import { describe, expect, it } from "vitest";

import {
  parseNewsletterCitations,
  unwrapInlineFormatting,
} from "./parse-newsletter-citations.js";
import type { NewsletterDocument } from "./newsletter-document.js";

/**
 * Serializes a type-checked newsletter document into a stored body string.
 *
 * @param sections - Sections of a valid document.
 * @returns The body string as it would be stored in `Newsletter.content`.
 */
const buildDocumentBody = (sections: NewsletterDocument["sections"]): string =>
  JSON.stringify({ version: 1, sections } satisfies NewsletterDocument);

describe("unwrapInlineFormatting", () => {
  it("strips surrounding **bold**", () => {
    expect(unwrapInlineFormatting("**Sample earnings**")).toBe(
      "Sample earnings",
    );
  });

  it("strips surrounding *italic*", () => {
    expect(unwrapInlineFormatting("*Sample earnings*")).toBe("Sample earnings");
  });

  it("strips a nested __bold__ inside **wrapper**", () => {
    expect(unwrapInlineFormatting("**__Sample Q2__**")).toBe("Sample Q2");
  });

  it("returns input unchanged when nothing wraps it", () => {
    expect(unwrapInlineFormatting("Sample Q2 earnings")).toBe(
      "Sample Q2 earnings",
    );
  });
});

describe("parseNewsletterCitations", () => {
  it("returns [] for empty input", () => {
    expect(parseNewsletterCitations("")).toStrictEqual([]);
  });

  it("returns [] for input with no links", () => {
    expect(
      parseNewsletterCitations("Morning briefing.\n\nNo links today."),
    ).toStrictEqual([]);
  });

  it("extracts markdown links and unwraps formatting in titles", () => {
    const body = [
      "Morning briefing.",
      "",
      "Markets rallied — see [**Sample Q2 earnings**](https://example.com/zzaa-q2).",
    ].join("\n");

    const citations = parseNewsletterCitations(body);

    expect(citations).toStrictEqual([
      {
        title: "Sample Q2 earnings",
        url: "https://example.com/zzaa-q2",
        domain: "example.com",
      },
    ]);
  });

  it("deduplicates by URL while preserving the first occurrence", () => {
    const body = [
      "Read [Sample](https://example.com/zzaa) and again [Sample again](https://example.com/zzaa).",
      "Read the full article: https://example.com/zzaa",
    ].join("\n");

    const citations = parseNewsletterCitations(body);

    expect(citations).toStrictEqual([
      {
        title: "Sample",
        url: "https://example.com/zzaa",
        domain: "example.com",
      },
    ]);
  });

  it("falls back to the URL as title for read-the-full-article links without an item", () => {
    const body = "Read the full article: https://example.com/standalone";

    const citations = parseNewsletterCitations(body);

    expect(citations).toStrictEqual([
      {
        title: "https://example.com/standalone",
        url: "https://example.com/standalone",
        domain: "example.com",
      },
    ]);
  });

  it("does not throw on malformed markdown links", () => {
    const body = "Half-link [missing close (https://example.com/x)";
    expect(() => parseNewsletterCitations(body)).not.toThrow();
    expect(parseNewsletterCitations(body)).toStrictEqual([]);
  });

  it("includes both markdown and Read-the-full-article links in document order", () => {
    const body = [
      "Markets rallied — see [Sample](https://example.com/zzaa).",
      "",
      "Example deliveries beat estimates.",
      "Read the full article: https://example.com/zzak",
    ].join("\n");

    const citations = parseNewsletterCitations(body);

    expect(citations.map((c) => c.url)).toStrictEqual([
      "https://example.com/zzaa",
      "https://example.com/zzak",
    ]);
  });

  it("pairs read-the-full-article URLs in document bodies with quick-hit article titles", () => {
    // Setup: the URL is followed by more prose so the trailing JSON quote stays out of the match.
    const body = buildDocumentBody([
      {
        key: "quick-hits",
        articles: [
          {
            title: "Sample beat",
            url: "https://example.com/zzaa-q2",
            points: [
              "Read the full article: https://example.com/zzaa-q2 for detail.",
            ],
          },
          {
            title: "Example beat",
            url: "https://example.com/zzak-q2",
            points: [
              "Read the full article: https://example.com/zzak-q2 for detail.",
            ],
          },
        ],
      },
    ]);

    const citations = parseNewsletterCitations(body);

    expect(citations.map((citation) => citation.url)).toStrictEqual([
      "https://example.com/zzaa-q2",
      "https://example.com/zzak-q2",
    ]);
    expect(citations[0]?.title).toBe("Sample beat");
    expect(citations[1]?.title).toBe("Example beat");
  });

  it("cites the article title, not a markdown link inside a point", () => {
    const body = buildDocumentBody([
      {
        key: "industry-pulse",
        articles: [
          {
            title: "Sample posts a record quarter",
            source: "Market Wire",
            url: "https://example.com/zzaa-q2",
            points: [
              "See [**Sample Q2 earnings**](https://example.com/zzaa-q2)",
            ],
          },
        ],
      },
    ]);

    const citations = parseNewsletterCitations(body);

    expect(citations).toHaveLength(1);
    expect(citations[0]?.url).toBe("https://example.com/zzaa-q2");
    expect(citations[0]?.domain).toBe("example.com");
    expect(citations[0]?.title).toBe("Sample posts a record quarter");
  });

  it("cites every article in a document even when no point carries a link", () => {
    const body = buildDocumentBody([
      {
        key: "industry-pulse",
        articles: [
          {
            title: "Sector holds steady",
            url: "https://example.com/pulse",
            points: ["Volumes were flat week over week."],
          },
        ],
      },
    ]);

    const citations = parseNewsletterCitations(body);

    expect(citations).toStrictEqual([
      {
        title: "Sector holds steady",
        url: "https://example.com/pulse",
        domain: "example.com",
      },
    ]);
  });
});
