/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import {
  normalizeEntityName,
  textNamesMarketParties,
  textNamesMarketParty,
  type MarketPartyMatch,
  type MarketPartyProfile,
} from "./market-party-names.js";

const context = (
  competitors: { name: string; aliases: string[] }[],
  regulators: { name: string; aliases: string[] }[] = [],
): MarketPartyProfile => ({ competitors, regulators });

const coffeeIssuer = context(
  [
    { name: "Kopi MerekDua", aliases: ["Kopi MerekDua"] },
    { name: "MerekTiga Coffee", aliases: ["MerekTiga"] },
  ],
  [
    {
      name: "Otoritas Contoh",
      aliases: ["OKC", "Badan OKC"],
    },
  ],
);

describe("textNamesMarketParty", () => {
  it("finds a regulator named only by its alias", () => {
    const match = textNamesMarketParty(
      "Batas BPA Dipangkas Drastis 12 Kali Lipat, OKC Perketat Aturan Galon Guna Ulang",
      coffeeIssuer,
    );

    expect(match).toStrictEqual({
      kind: "regulator",
      name: "Otoritas Contoh",
      surfaceForm: "OKC",
    });
  });

  it("finds a competitor named by its alias", () => {
    const match = textNamesMarketParty(
      "MEREKTIGA COFFEE Collaborates with Budi Sampel to Launch a New Series",
      coffeeIssuer,
    );

    expect(match).toStrictEqual({
      kind: "competitor",
      name: "MerekTiga Coffee",
      surfaceForm: "MerekTiga",
    });
  });

  it("finds a competitor by the brand token of its registered name", () => {
    const telecomIssuer = context([
      { name: "Contohkom Indonesia (Persero)", aliases: ["ZZAA"] },
    ]);

    const match = textNamesMarketParty(
      "Forum Digital 2026: Contohkom Pacu Transformasi di Era AI",
      telecomIssuer,
    );

    expect(match).toStrictEqual({
      kind: "competitor",
      name: "Contohkom Indonesia (Persero)",
      surfaceForm: "Contohkom",
    });
  });

  it("does not match an ordinary Indonesian word inside a company name", () => {
    const match = textNamesMarketParty(
      "Intip Booth Contoh Dua di Pameran Energi 2026, Ada Kopi Geothermal",
      coffeeIssuer,
    );

    expect(match).toBeNull();
  });

  it("does not match a symbol-like alias as an English word", () => {
    const estateIssuer = context([
      { name: "Sampel Industrial Estate", aliases: ["ZZAB"] },
    ]);

    const match = textNamesMarketParty(
      "The zzab industrial policy for the year ahead",
      estateIssuer,
    );

    expect(match).toBeNull();
  });

  it("does not match a generic token shared by many company names", () => {
    const bankIssuer = context([
      { name: "Bank Contoh Indonesia (Persero)", aliases: ["ZZAC"] },
    ]);

    const match = textNamesMarketParty(
      "Industri perbankan nasional tumbuh di Indonesia",
      bankIssuer,
    );

    expect(match).toBeNull();
  });

  it("returns null without issuer context", () => {
    expect(textNamesMarketParty("Anything at all", null)).toBeNull();
  });

  it("returns null for empty text", () => {
    expect(textNamesMarketParty("   ", coffeeIssuer)).toBeNull();
  });
});

describe("textNamesMarketParties", () => {
  it("returns every party the text names, not only the first", () => {
    const matches = textNamesMarketParties(
      "Kopi MerekDua dan MerekTiga sama-sama menunggu aturan baru OKC",
      coffeeIssuer,
    );

    expect(matches.map((match: MarketPartyMatch) => match.name)).toStrictEqual([
      "Kopi MerekDua",
      "MerekTiga Coffee",
      "Otoritas Contoh",
    ]);
  });

  it("reports a party once however many of its spellings the text carries", () => {
    const retailIssuer = context([
      { name: "Mitra Contoh Satu", aliases: ["ZZAD", "MerekSatu"] },
    ]);

    const matches = textNamesMarketParties(
      "MerekSatu, yang dioperasikan ZZAD, membuka gerai baru",
      retailIssuer,
    );

    expect(matches).toStrictEqual([
      {
        kind: "competitor",
        name: "Mitra Contoh Satu",
        surfaceForm: "ZZAD",
      },
    ]);
  });

  it("returns nothing for an empty text", () => {
    expect(textNamesMarketParties("   ", coffeeIssuer)).toStrictEqual([]);
  });
});

describe("normalizeEntityName", () => {
  it("normalises two spellings of one company alike", () => {
    const withLegalForm = normalizeEntityName(
      "PT MerekSatu Kopi Indonesia Tbk",
    );
    const withoutLegalForm = normalizeEntityName("MerekSatu Kopi Indonesia");

    expect(withLegalForm).toBe("mereksatu kopi indonesia");
    expect(withoutLegalForm).toBe("mereksatu kopi indonesia");
  });

  it("drops case, punctuation and diacritics", () => {
    expect(normalizeEntityName("Cóntohkom Indonesia (Persero)")).toBe(
      "contohkom indonesia",
    );
  });

  it("returns an empty string for a name carrying nothing distinctive", () => {
    expect(normalizeEntityName("PT Tbk")).toBe("");
  });
});
