import { describe, expect, it } from "vitest";

import { dropRepeatedClaims, figureKeys } from "./repeated-claim-dedup.js";

describe("figureKeys", () => {
  it("collapses the same amount written in English and Indonesian scale words", () => {
    const english = figureKeys("Revenue reached Rp75.9 trillion in H1 2026.");
    const indonesian = figureKeys("Pendapatan mencapai Rp75,9 triliun.");

    expect(english.has("75.9t")).toBe(true);
    expect(indonesian.has("75.9t")).toBe(true);
  });

  it("keeps percentages distinct from bare numbers", () => {
    const keys = figureKeys("EBITDA rose 54% to $168 million.");

    expect(keys.has("54%")).toBe(true);
    expect(keys.has("168m")).toBe(true);
  });

  it("ignores single digits, which carry no identity", () => {
    expect(figureKeys("Three new stores opened, 1 of them abroad.").size).toBe(
      0,
    );
  });
});

describe("dropRepeatedClaims", () => {
  it("keeps a point that adds a figure the earlier point never carried", () => {
    const result = dropRepeatedClaims([
      "Data center demand grew 10.9% across the sector in the first half",
      "ZZAB posted revenue of Rp1.77 trillion and net profit of Rp732.5 billion, growing 10.9% and 9.7%",
    ]);

    expect(result.dropped).toHaveLength(0);
  });

  it("does not treat a shared reporting year as a repeated figure", () => {
    const result = dropRepeatedClaims([
      "ZZAB posted revenue of Rp1.77 trillion and net profit of Rp732.5 billion in H1/2026",
      "Revenue grew 10.9% and net profit rose 9.7% year-on-year for H1/2026",
    ]);

    expect(result.dropped).toHaveLength(0);
  });

  it("drops ZZAC's half-year revenue after its first telling", () => {
    const result = dropRepeatedClaims([
      "Contoh Satu posts Rp75.9 trillion revenue, up 3.9% year-on-year in H1 2026",
      "B2B Infrastructure revenue grows 19%, MerekSatu's digital business data jumps 11%",
      "Contoh Satu's consolidated revenue rose 3.9% to Rp 75.9 trillion in H1 2026",
    ]);

    expect(result.points).toEqual([
      "Contoh Satu posts Rp75.9 trillion revenue, up 3.9% year-on-year in H1 2026",
      "B2B Infrastructure revenue grows 19%, MerekSatu's digital business data jumps 11%",
    ]);
    expect(result.dropped).toHaveLength(1);
  });

  it("drops MerekDua's EBITDA and buyback when each is stated twice", () => {
    const result = dropRepeatedClaims([
      "Adjusted EBITDA rises 54% YoY to $168 million, 18th profitable quarter",
      "MerekDua announced $750 million share buyback and plans MerekTiga Taiwan acquisition",
      "MerekDua Holdings' Q2 2026 adjusted EBITDA rose 54% to $168 million",
      "MerekDua Holdings will repurchase up to $750 million of its outstanding shares",
    ]);

    expect(result.dropped).toHaveLength(2);
    expect(result.points).toHaveLength(2);
  });

  it("keeps two different facts that happen to share a number", () => {
    const result = dropRepeatedClaims([
      "Ferronickel sales surged 32% to 7,605 tons in H1 2026.",
      "Bank Contoh net profit grew 32% on stronger lending margins.",
    ]);

    expect(result.dropped).toEqual([]);
  });

  it("keeps distinct figures from the same company", () => {
    const result = dropRepeatedClaims([
      "ZZAA net profit rose 33.3% to Rp390.3 billion in H1 2026.",
      "ZZAA operating profit increased 32.3% to Rp509.8 billion.",
      "ZZAA net sales grew 6.3% to Rp4.5 trillion.",
    ]);

    expect(result.dropped).toEqual([]);
    expect(result.points).toHaveLength(3);
  });

  it("keeps points carrying no figure at all", () => {
    const result = dropRepeatedClaims([
      "Focus remains on product quality, fast service, and cleanliness.",
      "Management reiterated its expansion strategy for the year.",
    ]);

    expect(result.dropped).toEqual([]);
  });

  it("keeps the first telling and drops the later one", () => {
    const result = dropRepeatedClaims([
      "First telling: revenue reached Rp75.9 trillion in H1 2026.",
      "Second telling: revenue reached Rp75.9 trillion in H1 2026.",
    ]);

    expect(result.points).toEqual([
      "First telling: revenue reached Rp75.9 trillion in H1 2026.",
    ]);
  });
});
