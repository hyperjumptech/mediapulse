/** @vitest-environment node */
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@mediapulse/database", () => ({
  prisma: {},
}));

vi.mock("./search-query-yield.js", () => ({
  getQueryYieldSummary: vi.fn().mockResolvedValue({
    perIntent: [],
    perPersona: [],
  }),
}));

const TICKER_ID = "11111111-1111-4111-a111-111111111111";

let getQueryAnalysisContext: typeof import("./query-analysis.js").getQueryAnalysisContext;
let createInMemoryTickerProfileSource: typeof import("./ticker-profile/ticker-profile-source.js").createInMemoryTickerProfileSource;
let getProvenQueries: typeof import("./query-analysis.js").getProvenQueries;

beforeAll(async () => {
  ({ getQueryAnalysisContext, getProvenQueries } =
    await import("./query-analysis.js"));
  ({ createInMemoryTickerProfileSource } =
    await import("./ticker-profile/ticker-profile-source.js"));
});

describe("getProvenQueries", () => {
  const rowsFor = (rows: unknown[]) => ({
    searchQuery: { findMany: vi.fn().mockResolvedValue(rows) },
  });

  it("ranks distinct query texts by novel articles produced", async () => {
    const db = rowsFor([
      {
        text: "harga batu bara acuan",
        intent: "industryPulse",
        searchQueryYields: [{ novelArticleCount: 3 }, { novelArticleCount: 2 }],
      },
      {
        text: "Contoh Empat produksi",
        intent: "issuerPerformance",
        searchQueryYields: [{ novelArticleCount: 9 }],
      },
    ]);

    const result = await getProvenQueries(TICKER_ID, db);

    expect(result.map((row) => row.text)).toEqual([
      "Contoh Empat produksi",
      "harga batu bara acuan",
    ]);
    expect(result[0]?.novelArticleCount).toBe(9);
    expect(result[1]?.novelArticleCount).toBe(5);
  });

  it("merges the same phrasing across regenerated sets", async () => {
    const db = rowsFor([
      {
        text: "harga batu bara acuan",
        intent: "industryPulse",
        searchQueryYields: [{ novelArticleCount: 2 }],
      },
      {
        text: "Harga Batu Bara Acuan",
        intent: "industryPulse",
        searchQueryYields: [{ novelArticleCount: 4 }],
      },
    ]);

    const result = await getProvenQueries(TICKER_ID, db);

    expect(result).toHaveLength(1);
    expect(result[0]?.novelArticleCount).toBe(6);
  });

  it("drops a query that produced nothing novel", async () => {
    const db = rowsFor([
      {
        text: "promo 17 Agustus",
        intent: "industryPulse",
        searchQueryYields: [{ novelArticleCount: 0 }, { novelArticleCount: 0 }],
      },
    ]);

    expect(await getProvenQueries(TICKER_ID, db)).toEqual([]);
  });

  it("reads only the recent window", async () => {
    const db = rowsFor([]);
    await getProvenQueries(
      TICKER_ID,
      db,
      () => new Date("2026-08-21T00:00:00Z"),
    );
    const args = db.searchQuery.findMany.mock.calls[0]?.[0] as {
      where: { searchQueryYields: { some: { runDate: { gte: Date } } } };
    };

    expect(args.where.searchQueryYields.some.runDate.gte.toISOString()).toBe(
      "2026-07-22T00:00:00.000Z",
    );
  });
});

describe("getQueryAnalysisContext", () => {
  it("returns the ticker with no classification and a null profile when the knowledge graph has no profile", async () => {
    const findUniqueOrThrow = vi.fn().mockResolvedValue({
      id: TICKER_ID,
      symbol: "ACME",
      name: "Acme Co",
    });
    const db = {
      ticker: { findUniqueOrThrow },
      searchQuerySet: {
        updateMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        findUnique: vi.fn(),
        delete: vi.fn(),
      },
      searchQuery: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
    };

    const profileSource = vi.fn(createInMemoryTickerProfileSource(new Map()));

    const payload = await getQueryAnalysisContext(
      { tickerId: TICKER_ID },
      db,
      profileSource,
    );

    expect(payload).toEqual({
      ticker: {
        id: TICKER_ID,
        symbol: "ACME",
        name: "Acme Co",
        sector: null,
        industry: null,
        subSector: null,
        subIndustry: null,
        businessActivity: null,
        aliases: [],
      },
      profile: null,
      provenQueries: [],
    });
    expect(findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: TICKER_ID },
      select: { id: true, symbol: true, name: true },
    });
    expect(profileSource).toHaveBeenCalledWith(["ACME"]);
  });

  it("shapes the curated profile into both language sides", async () => {
    const db = {
      ticker: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({
          id: TICKER_ID,
          symbol: "ZZAA",
          name: "Contoh Satu Indonesia",
        }),
      },
      searchQuerySet: {
        updateMany: vi.fn(),
        create: vi.fn(),
        update: vi.fn(),
        findUnique: vi.fn(),
        delete: vi.fn(),
      },
      searchQuery: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
    };

    const profileSource = createInMemoryTickerProfileSource(
      new Map([
        [
          "ZZAA",
          {
            companyOverview: "Thermal coal producer.",
            businessOperation: "Mines and sells thermal coal.",
            companyOverviewIndonesian: "",
            businessOperationIndonesian: "",
            names: [
              "Contoh Satu Indonesia",
              "PT Contoh Satu Indonesia Tbk",
              "Grup Contoh",
            ],
            brands: ["MerekSatu"],
            subsidiaries: ["Contoh Dua"],
            ambiguousNames: ["Grup Contoh"],
            commodities: [
              {
                name: "Coal",
                nameIndonesian: "Batu bara",
                relation: "produces",
              },
            ],
            regulations: [
              {
                name: "Kepmen Kemcon 399.K/2023",
                description: "Domestic market obligation for coal.",
                issuer: "Kemcon",
                status: "in force",
              },
            ],
            sectorIndonesian: "Energi",
            sectorEnglish: "Energy",
            subSectorIndonesian: "Batu Bara",
            subSectorEnglish: "Coal",
            industryIndonesian: "Batu Bara Termal",
            industryEnglish: "Thermal Coal",
            subIndustryIndonesian: "Penambangan Batu Bara Termal",
            subIndustryEnglish: "Thermal Coal Mining",
            aliases: ["ZZAA", "Contoh Satu"],
            competitors: [
              { name: "Contoh Tiga", aliases: ["ZZAC"] },
              { name: 42, aliases: ["bad"] },
            ],
            regulators: [{ name: "Kementerian Contoh" }],
          },
        ],
      ]),
    );

    const payload = await getQueryAnalysisContext(
      { tickerId: TICKER_ID },
      db,
      profileSource,
    );

    expect(payload.profile?.sector).toEqual({
      indonesian: "Energi",
      english: "Energy",
    });
    expect(payload.profile?.subIndustry.english).toBe("Thermal Coal Mining");
    expect(payload.profile?.competitors).toEqual([
      { name: "Contoh Tiga", aliases: ["ZZAC"] },
    ]);
    expect(payload.profile?.regulators).toEqual([
      { name: "Kementerian Contoh", aliases: [] },
    ]);
    expect(payload.profile).toMatchObject({
      brands: ["MerekSatu"],
      subsidiaries: ["Contoh Dua"],
      ambiguousNames: ["Grup Contoh"],
      commodities: [
        { name: "Coal", nameIndonesian: "Batu bara", relation: "produces" },
      ],
      regulations: [
        {
          name: "Kepmen Kemcon 399.K/2023",
          description: "Domestic market obligation for coal.",
          issuer: "Kemcon",
          status: "in force",
        },
      ],
    });
    expect(payload.ticker).toEqual({
      id: TICKER_ID,
      symbol: "ZZAA",
      name: "Contoh Satu Indonesia",
      aliases: ["Grup Contoh"],
      sector: "Energi",
      industry: "Batu Bara Termal",
      subSector: "Batu Bara",
      subIndustry: "Penambangan Batu Bara Termal",
      businessActivity: "Mines and sells thermal coal.",
    });
  });
});
