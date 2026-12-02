import { describe, expect, it } from "vitest";

import { properNounPhrases, ungroundedEntities } from "./entities-grounded.js";

describe("properNounPhrases", () => {
  it("keeps a multi-word name together", () => {
    expect(
      properNounPhrases("The lender said Bank Contoh Enam led the market."),
    ).toContain("Bank Contoh Enam");
  });

  it("skips the word that opens a sentence", () => {
    expect(
      properNounPhrases("Earthquake damage was reported across the province."),
    ).toStrictEqual([]);
  });

  it("skips the opening word of each sentence, not only the first", () => {
    const phrases = properNounPhrases(
      "Kemcon is monitoring recovery. Recovery continues across the region.",
    );

    expect(phrases).toStrictEqual([]);
  });

  it("collects names that appear after the opening word", () => {
    const phrases = properNounPhrases(
      "The outage hit Contoh Satu, Contoh Dua, and Contoh Tiga in NTT.",
    );

    expect(phrases).toStrictEqual([
      "Contoh Satu",
      "Contoh Dua",
      "Contoh Tiga",
      "NTT",
    ]);
  });
});

describe("ungroundedEntities", () => {
  const earthquakeTitle =
    "Gempa NTT: 200 BTS Terdampak, Kemcon Pantau Pemulihan Jaringan Komunikasi";

  it("flags operators the article's own title never names", () => {
    const point =
      "Earthquake magnitude 7.7 in Flores disrupted 200 BTS from Contoh Satu, Contoh Dua, and Contoh Tiga in NTT";

    expect(ungroundedEntities(point, earthquakeTitle)).toStrictEqual([
      "Flores",
      "Contoh Satu",
      "Contoh Dua",
      "Contoh Tiga",
    ]);
  });

  it("keeps a point whose only name is in the title", () => {
    const point = "Kemcon is monitoring the recovery of communication networks";

    expect(ungroundedEntities(point, earthquakeTitle)).toStrictEqual([]);
  });

  it("treats a headline abbreviation as its expansion", () => {
    const point = "The regulator said Bank Sentral Contoh launched the scheme";

    expect(
      ungroundedEntities(point, "BSC Luncurkan Kartu Kredit Indonesia"),
    ).toStrictEqual([]);
  });

  it("treats an abbreviation in the point as the title's expansion", () => {
    const point = "The report said BSC would keep the rate unchanged";

    expect(
      ungroundedEntities(point, "Bank Sentral Contoh Tahan Suku Bunga Acuan"),
    ).toStrictEqual([]);
  });

  it("grounds a name the title carries inside a longer phrase", () => {
    const point =
      "The bank said Contoh Lima would expand its enterprise segment";

    expect(
      ungroundedEntities(
        point,
        "Contoh Lima Indonesia Genjot Bisnis Enterprise",
      ),
    ).toStrictEqual([]);
  });

  it("grounds an English rendering of an Indonesian headline name", () => {
    const point =
      "The central bank said Bank Sentral Contoh launched the Indonesian Credit Card";

    expect(
      ungroundedEntities(point, "BSC Luncurkan Kartu Kredit Indonesia"),
    ).toStrictEqual([]);
  });

  it("still flags a name sharing no word with the title", () => {
    const point = "The outage hit Contoh Empat across Makassar";

    expect(
      ungroundedEntities(
        point,
        "Gempa NTT: 200 BTS Terdampak, Kemcon Pantau Pemulihan",
      ),
    ).toStrictEqual(["Contoh Empat", "Makassar"]);
  });

  it("returns nothing for a point asserting no name", () => {
    expect(
      ungroundedEntities("Revenue grew over the period", earthquakeTitle),
    ).toStrictEqual([]);
  });
});
