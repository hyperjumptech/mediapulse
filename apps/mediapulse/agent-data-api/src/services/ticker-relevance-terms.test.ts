/** @vitest-environment node */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@mediapulse/database", () => ({
  prisma: {
    ticker: {
      findMany: vi.fn(),
    },
    searchQuerySet: {
      findMany: vi.fn(),
    },
  },
}));

import { prisma } from "@mediapulse/database";

import {
  getTickerRelevanceTermsForAgent,
  taxonomyPhraseSegments,
} from "./ticker-relevance-terms";
import {
  createInMemoryTickerProfileSource,
  type TickerProfileRecord,
} from "./ticker-profile/ticker-profile-source.js";

const blankProfile: TickerProfileRecord = {
  companyOverview: "",
  businessOperation: "",
  companyOverviewIndonesian: "",
  businessOperationIndonesian: "",
  names: [],
  brands: [],
  subsidiaries: [],
  ambiguousNames: [],
  commodities: [],
  regulations: [],
  sectorIndonesian: "",
  sectorEnglish: "",
  subSectorIndonesian: "",
  subSectorEnglish: "",
  industryIndonesian: "",
  industryEnglish: "",
  subIndustryIndonesian: "",
  subIndustryEnglish: "",
  aliases: [],
  competitors: [],
  regulators: [],
};

const profilesFor = (symbol: string, profile: Partial<TickerProfileRecord>) =>
  createInMemoryTickerProfileSource(
    new Map([[symbol, { ...blankProfile, ...profile }]]),
  );

const noProfiles = createInMemoryTickerProfileSource(new Map());

const ANCHOR_TICKER_ID = "11111111-1111-4111-a111-111111111111";
const PEER_TICKER_ID = "22222222-2222-4222-a222-222222222222";
const INACTIVE_TICKER_ID = "33333333-3333-4333-a333-333333333333";

describe("taxonomyPhraseSegments", () => {
  it("recovers the business lines a descriptive label buries", () => {
    const segments = taxonomyPhraseSegments(
      "Batu Bara dengan Diversifikasi Emas dan EV",
    );

    expect(segments).toContain("Batu Bara");
    expect(segments).toContain("Emas");
    expect(segments).toContain("EV");
  });

  it("recovers the product word a coffee issuer is actually reported on", () => {
    const segments = taxonomyPhraseSegments(
      "Kedai Kopi Berbasis Aplikasi dan Pengantaran",
    );

    expect(segments).toContain("Kedai Kopi");
    expect(segments).toContain("Kopi");
  });

  it("keeps a plain single-term label as itself and adds nothing", () => {
    expect(taxonomyPhraseSegments("Bank")).toEqual(["Bank"]);
    expect(taxonomyPhraseSegments("Minuman Ringan")).toEqual([
      "Minuman Ringan",
      "Minuman",
      "Ringan",
    ]);
  });

  it("splits on punctuation as well as connectors", () => {
    const segments = taxonomyPhraseSegments(
      "Holding Bank, Asuransi dan Multifinance Grup",
    );

    expect(segments).toContain("Asuransi");
    expect(segments).toContain("Bank");
  });

  it("drops connectors and segments that name no business", () => {
    const segments = taxonomyPhraseSegments(
      "Pusat Data Tier IV untuk Penyedia Cloud Hyperscale",
    );

    expect(segments).toContain("Cloud");
    expect(segments).not.toContain("dan");
    expect(segments).not.toContain("untuk");
    expect(segments).not.toContain("Tier");
    expect(segments).not.toContain("IV");
  });

  it("does not emit a bare word from a single-word segment", () => {
    expect(taxonomyPhraseSegments("Kelistrikan")).toEqual(["Kelistrikan"]);
  });

  it("does not index a generic business verb or a compound fragment", () => {
    const coal = taxonomyPhraseSegments("Produksi Batu Bara");

    expect(coal).toContain("Produksi Batu Bara");
    expect(coal).not.toContain("Produksi");
    expect(coal).not.toContain("Batu");
    expect(coal).not.toContain("Bara");

    const industrial = taxonomyPhraseSegments(
      "Penjualan Lahan Industri dengan Jasa Pengelolaan Kawasan",
    );

    expect(industrial).toContain("Industri");
    expect(industrial).toContain("Kawasan");
    expect(industrial).not.toContain("Penjualan");
    expect(industrial).not.toContain("Jasa");
    expect(industrial).not.toContain("Pengelolaan");
  });

  it("never indexes a function word on its own", () => {
    const water = taxonomyPhraseSegments("Air Minum Dalam Kemasan");

    expect(water).toEqual(["Air Minum Dalam Kemasan", "Minum", "Kemasan"]);
  });

  it("keeps a sector-wide noun on its own only for broad terms", () => {
    expect(taxonomyPhraseSegments("Pusat Data")).toEqual([
      "Pusat Data",
      "Data",
    ]);
    expect(taxonomyPhraseSegments("Pusat Data", "specific")).toEqual([
      "Pusat Data",
    ]);
    expect(taxonomyPhraseSegments("Keuangan")).toEqual(["Keuangan"]);
    expect(taxonomyPhraseSegments("Keuangan", "specific")).toEqual([]);
  });

  it("returns nothing for a label made only of connectors", () => {
    expect(taxonomyPhraseSegments("dan untuk dengan")).toEqual([]);
  });
});

describe("getTickerRelevanceTermsForAgent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns no tickers when no search query set is active", async () => {
    // Setup
    vi.mocked(prisma.searchQuerySet.findMany).mockResolvedValueOnce(
      [] as never,
    );

    // Act
    const result = await getTickerRelevanceTermsForAgent({
      profileSource: noProfiles,
    });

    // Assert
    expect(result).toEqual({ tickers: [] });
    expect(prisma.ticker.findMany).not.toHaveBeenCalled();
  });

  it("only loads tickers that have an active search query set", async () => {
    // Setup
    vi.mocked(prisma.searchQuerySet.findMany).mockResolvedValueOnce([
      { tickerId: ANCHOR_TICKER_ID },
      { tickerId: ANCHOR_TICKER_ID },
    ] as never);
    vi.mocked(prisma.ticker.findMany).mockResolvedValueOnce([
      {
        id: ANCHOR_TICKER_ID,
        symbol: "ZZAA",
        name: "PT Contoh Satu Tbk",
      },
    ] as never);

    // Act
    const result = await getTickerRelevanceTermsForAgent({
      profileSource: noProfiles,
    });

    // Assert
    expect(prisma.ticker.findMany).toHaveBeenCalledTimes(1);
    expect(vi.mocked(prisma.ticker.findMany).mock.calls[0]?.[0]).toMatchObject({
      where: { id: { in: [ANCHOR_TICKER_ID] } },
    });
    expect(result.tickers.map((ticker) => ticker.id)).toEqual([
      ANCHOR_TICKER_ID,
    ]);
    expect(result.tickers).not.toContainEqual(
      expect.objectContaining({ id: INACTIVE_TICKER_ID }),
    );
  });

  it("yields only the symbol and name for a ticker without a profile", async () => {
    // Setup
    vi.mocked(prisma.searchQuerySet.findMany).mockResolvedValueOnce([
      { tickerId: ANCHOR_TICKER_ID },
    ] as never);
    vi.mocked(prisma.ticker.findMany).mockResolvedValueOnce([
      {
        id: ANCHOR_TICKER_ID,
        symbol: "XYZ",
        name: "Example Corp",
      },
    ] as never);

    // Act
    const result = await getTickerRelevanceTermsForAgent({
      profileSource: noProfiles,
    });

    // Assert
    expect(prisma.ticker.findMany).toHaveBeenCalledTimes(1);
    expect(result.tickers[0]?.terms).toEqual(["XYZ", "Example Corp"]);
  });

  it("keeps a name that differs from the symbol only by case, because a symbol matches only in capitals", async () => {
    // Setup
    vi.mocked(prisma.searchQuerySet.findMany).mockResolvedValueOnce([
      { tickerId: ANCHOR_TICKER_ID },
    ] as never);
    vi.mocked(prisma.ticker.findMany).mockResolvedValueOnce([
      {
        id: ANCHOR_TICKER_ID,
        symbol: "ZZAA",
        name: " zzaa ",
      },
    ] as never);

    // Act
    const result = await getTickerRelevanceTermsForAgent({
      profileSource: noProfiles,
    });

    // Assert
    expect(result.tickers[0]?.terms).toEqual(["ZZAA", "zzaa"]);
  });

  it("takes terms from the curated profile and skips the sector peer query", async () => {
    // Setup
    vi.mocked(prisma.searchQuerySet.findMany).mockResolvedValueOnce([
      { tickerId: ANCHOR_TICKER_ID },
    ] as never);
    vi.mocked(prisma.ticker.findMany).mockResolvedValueOnce([
      {
        id: ANCHOR_TICKER_ID,
        symbol: "ZZAB",
        name: "PT Contoh Dua Tbk",
      },
    ] as never);

    const profileSource = profilesFor("ZZAB", {
      sectorIndonesian: "Energi",
      subSectorIndonesian: "Batu Bara",
      industryIndonesian: "Batu Bara Termal",
      subIndustryIndonesian: "Batu Bara Kalori Menengah",
      aliases: ["Contoh Dua", "Grup Contoh"],
      competitors: [
        { name: "Contoh Tiga Makmur", aliases: ["ZZAC", "CTM"] },
        { name: "Contoh Empat", aliases: ["ZZAD"] },
      ],
    });

    // Act
    const result = await getTickerRelevanceTermsForAgent({ profileSource });

    // Assert
    expect(prisma.ticker.findMany).toHaveBeenCalledTimes(1);
    expect(result.tickers[0]?.terms).toEqual([
      "ZZAB",
      "PT Contoh Dua Tbk",
      "Contoh Dua",
      "Grup Contoh",
      "Contoh Tiga Makmur",
      "ZZAC",
      "CTM",
      "Contoh Empat",
      "ZZAD",
      "Energi",
      "Batu Bara",
      "Batu Bara Termal",
      "Termal",
      "Batu Bara Kalori Menengah",
      "Kalori",
    ]);
    expect(result.tickers[0]?.issuerTerms).toEqual([
      "ZZAB",
      "PT Contoh Dua Tbk",
      "Contoh Dua",
      "Grup Contoh",
    ]);
    expect(result.tickers[0]?.industryTerms).toEqual([
      "Energi",
      "Batu Bara",
      "Batu Bara Termal",
      "Batu Bara Kalori Menengah",
    ]);
    expect(result.tickers[0]?.competitorTerms).toEqual([
      "Contoh Tiga Makmur",
      "ZZAC",
      "CTM",
      "Contoh Empat",
      "ZZAD",
    ]);
  });

  it("marks the issuer's and its competitors' ambiguous names, matching a symbol only in its own casing", async () => {
    // Setup
    vi.mocked(prisma.searchQuerySet.findMany).mockResolvedValueOnce([
      { tickerId: ANCHOR_TICKER_ID },
    ] as never);
    vi.mocked(prisma.ticker.findMany).mockResolvedValueOnce([
      { id: ANCHOR_TICKER_ID, symbol: "ZZAE", name: "Contoh Lima (Persero)" },
    ] as never);

    const profileSource = profilesFor("ZZAE", {
      aliases: ["Lima", "MerekSatu City"],
      ambiguousNames: ["Lima", "MerekSatu City"],
      competitors: [
        {
          name: "CE (Persero)",
          aliases: ["ZZAF", "CE"],
          ambiguousNames: ["CE"],
        },
      ],
    });

    // Act
    const result = await getTickerRelevanceTermsForAgent({ profileSource });

    // Assert
    expect(result.tickers[0]?.issuerTerms).toEqual([
      "ZZAE",
      "Contoh Lima (Persero)",
      "Lima",
      "MerekSatu City",
    ]);
    expect(result.tickers[0]?.ambiguousTerms).toEqual([
      "Lima",
      "MerekSatu City",
    ]);
  });

  it("keeps a curated peer alias that is not an exchange ticker symbol", async () => {
    // Setup
    vi.mocked(prisma.searchQuerySet.findMany).mockResolvedValueOnce([
      { tickerId: ANCHOR_TICKER_ID },
    ] as never);
    vi.mocked(prisma.ticker.findMany).mockResolvedValueOnce([
      {
        id: ANCHOR_TICKER_ID,
        symbol: "ZZAG",
        name: "PT Contoh Tujuh Tbk",
      },
    ] as never);

    const profileSource = profilesFor("ZZAG", {
      sectorIndonesian: "Barang Konsumen Primer",
      subSectorIndonesian: "Makanan & Minuman",
      industryIndonesian: "Jaringan Kedai Kopi",
      subIndustryIndonesian: "Kedai Kopi Berbasis Aplikasi",
      aliases: ["MerekDua Coffee"],
      competitors: [
        { name: "Contoh Delapan", aliases: ["ZZAH", "MerekTiga"] },
        { name: "Kopi Sampel", aliases: ["Sampel", "PT"] },
      ],
    });

    // Act
    const result = await getTickerRelevanceTermsForAgent({ profileSource });
    const terms = result.tickers[0]?.terms ?? [];

    // Assert
    expect(terms).toContain("MerekTiga");
    expect(terms).toContain("Sampel");
    expect(terms).not.toContain("PT");
  });

  it("loads every active ticker in one query and guesses no peers", async () => {
    // Setup
    vi.mocked(prisma.searchQuerySet.findMany).mockResolvedValueOnce([
      { tickerId: ANCHOR_TICKER_ID },
      { tickerId: PEER_TICKER_ID },
    ] as never);
    vi.mocked(prisma.ticker.findMany).mockResolvedValueOnce([
      {
        id: ANCHOR_TICKER_ID,
        symbol: "ZZAA",
        name: "PT Contoh Satu Tbk",
      },
      {
        id: PEER_TICKER_ID,
        symbol: "ZZAI",
        name: "Contoh Sembilan Tbk",
      },
    ] as never);

    // Act
    const result = await getTickerRelevanceTermsForAgent({
      profileSource: noProfiles,
    });

    // Assert
    expect(prisma.ticker.findMany).toHaveBeenCalledTimes(1);
    expect(result.tickers.map((ticker) => ticker.terms)).toEqual([
      ["ZZAA", "PT Contoh Satu Tbk"],
      ["ZZAI", "Contoh Sembilan Tbk"],
    ]);
  });
});
