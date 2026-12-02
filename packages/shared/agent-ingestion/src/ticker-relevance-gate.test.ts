/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import {
  buildRelevanceMatchText,
  createTickerRelevanceMatcher,
  routingRelevanceTerms,
} from "./ticker-relevance-gate";

const bankContohSatu = {
  id: "11111111-1111-4111-a111-111111111111",
  symbol: "ZZAA",
  terms: ["ZZAA", "Bank Contoh Satu", "Financials"],
};

describe("createTickerRelevanceMatcher", () => {
  it("matches a symbol as a whole word in capitals", () => {
    const matcher = createTickerRelevanceMatcher([bankContohSatu]);
    const result = matcher.match("Laba ZZAA naik pada kuartal ini");

    expect(result).toEqual({
      tickerId: bankContohSatu.id,
      tickerSymbol: "ZZAA",
      term: "ZZAA",
    });
  });

  it("keeps a name that differs from the symbol only by case", () => {
    const matcher = createTickerRelevanceMatcher([
      {
        id: "12121212-1212-4212-a212-121212121212",
        symbol: "ZZAC",
        terms: ["ZZAC", "ZzAc"],
      },
    ]);

    expect(matcher.match("ZzAc catat laba bersih")?.term).toBe("ZzAc");
  });

  it("does not match a symbol written as an ordinary lowercase word", () => {
    const matcher = createTickerRelevanceMatcher([
      {
        id: "55555555-5555-4555-a555-555555555555",
        symbol: "ZZAD",
        terms: ["ZZAD", "Contoh Empat"],
      },
    ]);

    expect(matcher.match("Petugas menulis zzad di lapangan")).toBeNull();
    expect(matcher.match("Saham ZZAD menguat")).not.toBeNull();
  });

  it("does not match a symbol embedded inside a longer word", () => {
    const matcher = createTickerRelevanceMatcher([bankContohSatu]);

    expect(matcher.match("The ZZAAX fund posted gains")).toBeNull();
    expect(matcher.match("Report from XZZAA analysts")).toBeNull();
    expect(matcher.match("ZZAA2 is a different instrument")).toBeNull();
  });

  it("matches a symbol adjacent to punctuation and line breaks", () => {
    const matcher = createTickerRelevanceMatcher([bankContohSatu]);

    expect(matcher.match("Shares of (ZZAA) rose.")).not.toBeNull();
    expect(matcher.match("Coverage:\nZZAA, ZZAB")).not.toBeNull();
  });

  it("matches a multi-word term only as a full phrase", () => {
    const matcher = createTickerRelevanceMatcher([bankContohSatu]);

    expect(matcher.match("PT Bank Contoh Satu Tbk reported")).not.toBeNull();
    expect(matcher.match("Bank Daerah and Contoh Satu news")).toBeNull();
  });

  it("tolerates collapsed whitespace inside a multi-word term", () => {
    const matcher = createTickerRelevanceMatcher([bankContohSatu]);
    const result = matcher.match("Bank  Contoh\nSatu announced a dividend");

    expect(result?.term).toBe("Bank Contoh Satu");
  });

  it("escapes regular expression metacharacters in terms", () => {
    const matcher = createTickerRelevanceMatcher([
      {
        id: "22222222-2222-4222-a222-222222222222",
        symbol: "ZZAA.JK",
        terms: ["ZZAA.JK"],
      },
    ]);

    expect(matcher.match("Quote for ZZAA.JK today")).not.toBeNull();
    expect(matcher.match("Quote for ZZAAXJK today")).toBeNull();
  });

  it("reports the ticker that owns the matched term", () => {
    const matcher = createTickerRelevanceMatcher([
      bankContohSatu,
      {
        id: "33333333-3333-4333-a333-333333333333",
        symbol: "ZZAE",
        terms: ["ZZAE", "Contoh Lima"],
      },
    ]);
    const result = matcher.match("Contoh Lima expands its data centres");

    expect(result).toEqual({
      tickerId: "33333333-3333-4333-a333-333333333333",
      tickerSymbol: "ZZAE",
      term: "Contoh Lima",
    });
  });

  it("skips blank terms and reports an empty matcher when nothing compiles", () => {
    const matcher = createTickerRelevanceMatcher([
      {
        id: "44444444-4444-4444-a444-444444444444",
        symbol: "EMPTY",
        terms: ["", "   "],
      },
    ]);

    expect(matcher.isEmpty).toBe(true);
    expect(matcher.match("Any text at all")).toBeNull();
  });

  it("reports an empty matcher when no tickers are returned", () => {
    const matcher = createTickerRelevanceMatcher([]);

    expect(matcher.isEmpty).toBe(true);
    expect(matcher.match("Any text at all")).toBeNull();
  });

  it("returns null for blank candidate text", () => {
    const matcher = createTickerRelevanceMatcher([bankContohSatu]);

    expect(matcher.match("   ")).toBeNull();
  });
});

describe("matchAll", () => {
  const bankContohDua = {
    id: "66666666-6666-4666-a666-666666666666",
    symbol: "ZZAB",
    terms: ["ZZAB", "Bank Contoh Dua", "ZZAA", "Bank"],
    issuerTerms: ["ZZAB", "Bank Contoh Dua"],
    competitorTerms: ["ZZAA"],
  };
  const bankContohTiga = {
    id: "77777777-7777-4777-a777-777777777777",
    symbol: "ZZAF",
    terms: ["ZZAF", "Bank Contoh Tiga", "Bank"],
    issuerTerms: ["ZZAF", "Bank Contoh Tiga"],
    competitorTerms: [],
  };
  const coalMiner = {
    id: "88888888-8888-4888-a888-888888888888",
    symbol: "ZZAG",
    terms: ["ZZAG", "Contoh Tujuh", "Batu Bara"],
    issuerTerms: ["ZZAG", "Contoh Tujuh"],
    competitorTerms: [],
  };

  it("reports every ticker the text matches, each on its first matching term", () => {
    const matcher = createTickerRelevanceMatcher([
      bankContohTiga,
      bankContohDua,
      coalMiner,
    ]);
    const matched = matcher.matchAll(
      "Laba Bank Contoh Dua (ZZAB) Oktober 2026 tembus Rp46,52 triliun",
    );

    expect(matched).toEqual([
      { tickerId: bankContohTiga.id, tickerSymbol: "ZZAF", term: "Bank" },
      { tickerId: bankContohDua.id, tickerSymbol: "ZZAB", term: "ZZAB" },
    ]);
  });

  it("returns no ticker for text none of them matches", () => {
    const matcher = createTickerRelevanceMatcher([bankContohTiga, coalMiner]);

    expect(matcher.matchAll("Harga emas naik tipis")).toEqual([]);
    expect(matcher.matchAll("   ")).toEqual([]);
  });

  it("tells whether the terms say which names belong to the issuer", () => {
    expect(createTickerRelevanceMatcher([bankContohTiga]).hasNamedTerms).toBe(
      true,
    );
    expect(createTickerRelevanceMatcher([bankContohSatu]).hasNamedTerms).toBe(
      false,
    );
  });
});

describe("routingRelevanceTerms", () => {
  it("routes on issuer, competitor and specific industry terms only", () => {
    const routed = routingRelevanceTerms({
      id: "99999999-9999-4999-a999-999999999999",
      symbol: "ZZAA",
      terms: ["ZZAA", "Bank Contoh Satu", "ZZAB", "Bank", "Keuangan"],
      issuerTerms: ["ZZAA", "Bank Contoh Satu"],
      competitorTerms: ["ZZAB"],
      industryTerms: ["Bank"],
    });

    expect(routed.terms).toEqual(["ZZAA", "Bank Contoh Satu", "ZZAB", "Bank"]);
  });

  it("leaves out a name that also means something else", () => {
    const routed = routingRelevanceTerms({
      id: "99999999-9999-4999-a999-999999999999",
      symbol: "ZZAH",
      terms: ["ZZAH", "Contoh Delapan Agro", "Mitra", "Sawit"],
      issuerTerms: ["ZZAH", "Contoh Delapan Agro", "Mitra"],
      competitorTerms: [],
      industryTerms: ["Sawit"],
      ambiguousTerms: ["Mitra"],
    });

    expect(routed.terms).toEqual(["ZZAH", "Contoh Delapan Agro", "Sawit"]);
  });

  it("keeps every term when the lists that split them are missing", () => {
    expect(routingRelevanceTerms(bankContohSatu)).toEqual(bankContohSatu);
  });
});

describe("terms that news copy never writes verbatim", () => {
  const cableMaker = {
    id: "22222222-2222-4222-a222-222222222222",
    symbol: "ZZAI",
    terms: [
      "ZZAI",
      "PT Contoh Sembilan Indonesia Tbk.",
      "Kelistrikan",
      "Komponen & Peralatan Kelistrikan",
      "Perindustrian",
    ],
  };

  it("matches an ampersand term against the Indonesian conjunction", () => {
    const ampersandOnly = createTickerRelevanceMatcher([
      {
        id: "55555555-5555-4555-a555-555555555555",
        symbol: "ZZAI",
        terms: ["Komponen & Peralatan Listrik"],
      },
    ]);

    expect(
      ampersandOnly.match("Komponen dan Peralatan Listrik naik tajam"),
    ).not.toBeNull();
    expect(
      ampersandOnly.match("Komponen and Peralatan Listrik demand rises"),
    ).not.toBeNull();
    expect(
      ampersandOnly.match("Komponen & Peralatan Listrik tetap kuat"),
    ).not.toBeNull();
    expect(ampersandOnly.match("Peralatan Listrik saja")).toBeNull();
  });

  it("matches the root word behind a nominalised taxonomy label", () => {
    const matcher = createTickerRelevanceMatcher([cableMaker]);
    const result = matcher.match(
      "Jaringan listrik adalah jalan tol baru Indonesia",
    );

    expect(result).toMatchObject({
      tickerSymbol: "ZZAI",
      term: "Kelistrikan",
    });
  });

  it("derives a root only for a single-word term", () => {
    const matcher = createTickerRelevanceMatcher([cableMaker]);

    expect(matcher.match("Pertumbuhan industri manufaktur melambat")).toEqual({
      tickerId: cableMaker.id,
      tickerSymbol: "ZZAI",
      term: "Perindustrian",
    });
    expect(matcher.match("Peralatan baru dipasang di pabrik")).toBeNull();
  });

  it("still requires a word boundary on a derived root", () => {
    const matcher = createTickerRelevanceMatcher([cableMaker]);

    expect(matcher.match("Perusahaan listriknya sedang tumbuh")).toBeNull();
    expect(matcher.match("Harga industrialisasi meningkat")).toBeNull();
  });

  it("takes the longest circumfix rather than a shorter overlapping one", () => {
    const matcher = createTickerRelevanceMatcher([
      {
        id: "44444444-4444-4444-a444-444444444444",
        symbol: "ZZAJ",
        terms: ["Perbankan"],
      },
    ]);

    expect(matcher.match("Laporan rbank dirilis")).toBeNull();
    expect(matcher.match("Kredit perbankan tumbuh")).not.toBeNull();
  });

  it("leaves a short root alone so common words stay unmatched", () => {
    const matcher = createTickerRelevanceMatcher([
      {
        id: "33333333-3333-4333-a333-333333333333",
        symbol: "ZZAF",
        terms: ["Keuangan", "Perbankan"],
      },
    ]);

    expect(matcher.match("Dia menabung uang di celengan")).toBeNull();
    expect(matcher.match("Antre di bank sejak pagi")).toBeNull();
    expect(matcher.match("Sektor keuangan tumbuh")).not.toBeNull();
  });
});

describe("buildRelevanceMatchText", () => {
  it("joins title and description", () => {
    const text = buildRelevanceMatchText("Article title", "Feed description");

    expect(text).toBe("Article title Feed description");
  });

  it("tolerates a missing title or description", () => {
    expect(buildRelevanceMatchText(undefined, "Feed description")).toBe(
      "Feed description",
    );
    expect(buildRelevanceMatchText("Article title", undefined)).toBe(
      "Article title",
    );
    expect(buildRelevanceMatchText(undefined, undefined)).toBe("");
  });
});
