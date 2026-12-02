/** @vitest-environment node */
import { describe, expect, it } from "vitest";

import type {
  NewsletterDocument,
  NewsletterSectionKey,
} from "@workspace/email-templates/newsletter-document";

import {
  computeRenderedShape,
  computeShippableShape,
  isBelowShippableFloor,
} from "./shippable-shape.js";

const documentFor = (
  sectionCounts: Partial<Record<NewsletterSectionKey, number>>,
): NewsletterDocument => ({
  version: 1,
  sections: Object.entries(sectionCounts).map(([key, count]) => ({
    key: key as NewsletterSectionKey,
    articles: Array.from({ length: count }, (_unused, index) => ({
      title: `${key} article ${String(index + 1)}`,
      url: `https://example.com/${key}/${String(index + 1)}`,
      points: ["a point"],
      source: "Example",
    })),
  })),
});

const sourcesFor = (
  sectionCounts: Record<string, number>,
): { section: string }[] =>
  Object.entries(sectionCounts).flatMap(([section, count]) =>
    Array.from({ length: count }, () => ({ section })),
  );

const FLOOR = { minShippableArticles: 2, minShippableSections: 2 };

describe("computeShippableShape", () => {
  it("ignores sources that were never assigned a section", () => {
    const shape = computeShippableShape([
      { section: "industryPulse" },
      { section: null },
      { section: undefined },
      { section: "   " },
    ]);

    expect(shape).toEqual({ articleCount: 1, sectionCount: 1 });
  });

  it("caps each section at the per-section maximum, as selection does", () => {
    const shape = computeShippableShape(
      sourcesFor({ industryPulse: 7, quickHits: 1 }),
    );

    expect(shape).toEqual({ articleCount: 4, sectionCount: 2 });
  });

  it("returns an empty shape for no sources", () => {
    expect(computeShippableShape([])).toEqual({
      articleCount: 0,
      sectionCount: 0,
    });
  });
});

describe("computeRenderedShape", () => {
  it("counts every rendered article, uncapped", () => {
    const shape = computeRenderedShape(
      documentFor({ "industry-pulse": 3, "quick-hits": 1 }),
    );

    expect(shape).toEqual({ articleCount: 4, sectionCount: 2 });
  });

  it("returns an empty shape for a document with no sections", () => {
    expect(computeRenderedShape(documentFor({}))).toEqual({
      articleCount: 0,
      sectionCount: 0,
    });
  });

  it("suppresses the ZZAR 2026-08-12 issue that the pre-generation check let through", () => {
    const predicted = computeShippableShape(
      sourcesFor({ competitiveLandscape: 1, dealsAndMovements: 1 }),
    );
    const rendered = computeRenderedShape(
      documentFor({ "competitive-landscape": 1 }),
    );

    expect(isBelowShippableFloor(predicted, FLOOR)).toBe(false);
    expect(isBelowShippableFloor(rendered, FLOOR)).toBe(true);
  });
});

describe("isBelowShippableFloor", () => {
  it("suppresses a single item in a single section", () => {
    const shape = computeShippableShape(
      sourcesFor({ competitiveLandscape: 1 }),
    );

    expect(isBelowShippableFloor(shape, FLOOR)).toBe(true);
  });

  it("suppresses two items crammed into one section", () => {
    const shape = computeShippableShape(
      sourcesFor({ competitiveLandscape: 2 }),
    );

    expect(isBelowShippableFloor(shape, FLOOR)).toBe(true);
  });

  it("ships a two-item issue spread across two sections", () => {
    const shape = computeShippableShape(
      sourcesFor({ competitiveLandscape: 1, dealsAndMovements: 1 }),
    );

    expect(isBelowShippableFloor(shape, FLOOR)).toBe(false);
  });
});

describe("calibration against the 2026-08-05 batch", () => {
  /** Section counts of every issue generated on 2026-08-05, by ticker. */
  const generatedIssues: Record<string, Record<string, number>> = {
    ZZAA: { industryPulse: 2, regulatoryPolicyWatch: 1 },
    ZZAB: { competitiveLandscape: 1, dealsAndMovements: 1 },
    ZZAC: { industryPulse: 1, quickHits: 1 },
    ZZAD: { industryPulse: 3, regulatoryPolicyWatch: 3 },
    ZZAE: {
      competitiveLandscape: 3,
      dealsAndMovements: 1,
      regulatoryPolicyWatch: 1,
      quickHits: 3,
    },
    ZZAF: { competitiveLandscape: 1, dealsAndMovements: 1 },
    ZZAG: {
      industryPulse: 2,
      dealsAndMovements: 1,
      regulatoryPolicyWatch: 3,
    },
    ZZAH: {
      industryPulse: 2,
      competitiveLandscape: 3,
      regulatoryPolicyWatch: 1,
      quickHits: 1,
    },
    ZZAI: { competitiveLandscape: 2, quickHits: 1 },
    ZZAJ: { industryPulse: 1, dealsAndMovements: 1 },
    ZZAK: { competitiveLandscape: 3, dealsAndMovements: 2, quickHits: 1 },
    ZZAL: { competitiveLandscape: 1, regulatoryPolicyWatch: 1 },
    ZZAM: { competitiveLandscape: 2, dealsAndMovements: 3 },
    ZZAN: { competitiveLandscape: 1, dealsAndMovements: 1 },
    ZZAO: { competitiveLandscape: 1, regulatoryPolicyWatch: 3 },
    ZZAP: { competitiveLandscape: 1 },
    ZZAQ: {
      competitiveLandscape: 2,
      dealsAndMovements: 3,
      regulatoryPolicyWatch: 2,
      disruptorsOrTech: 1,
      quickHits: 1,
    },
  };

  it("suppresses only the single-item issue, and no other", () => {
    const suppressed = Object.entries(generatedIssues)
      .filter(([, sections]) =>
        isBelowShippableFloor(
          computeShippableShape(sourcesFor(sections)),
          FLOOR,
        ),
      )
      .map(([symbol]) => symbol);

    expect(suppressed).toEqual(["ZZAP"]);
  });

  it("keeps the two issues that scored highest on review", () => {
    for (const symbol of ["ZZAB", "ZZAL"]) {
      const shape = computeShippableShape(
        sourcesFor(generatedIssues[symbol] ?? {}),
      );

      expect(isBelowShippableFloor(shape, FLOOR)).toBe(false);
    }
  });

  it("would take six sound issues with it if the article floor were raised to three", () => {
    const suppressed = Object.entries(generatedIssues)
      .filter(([, sections]) =>
        isBelowShippableFloor(computeShippableShape(sourcesFor(sections)), {
          minShippableArticles: 3,
          minShippableSections: 2,
        }),
      )
      .map(([symbol]) => symbol)
      .filter((symbol) => symbol !== "ZZAP");

    expect(suppressed).toEqual([
      "ZZAB",
      "ZZAC",
      "ZZAF",
      "ZZAJ",
      "ZZAL",
      "ZZAN",
    ]);
  });
});
