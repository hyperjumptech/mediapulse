import { describe, expect, it, vi } from "vitest";

import {
  MAX_SPARQL_QUERY_LENGTH,
  type SparqlBinding,
} from "@mediapulse/knowledge-graph";

import {
  COMPANY_FACTS_QUERY,
  LINKED_PARTIES_QUERY,
  MARKET_CONTEXT_QUERY,
  compareText,
  loadOrganonTickerProfiles,
  mapOrganonTickerProfiles,
} from "./organon-ticker-profiles.js";

const MP = "https://mediapulse.hyperjump.tech/ontology#";
const RDFS_LABEL = "http://www.w3.org/2000/01/rdf-schema#label";
const ALTERNATIVE = "http://purl.org/dc/terms/alternative";

const fact = (
  ticker: string,
  property: string,
  value: string,
  language?: string,
): SparqlBinding => ({
  ticker: { type: "literal", value: ticker },
  property: { type: "uri", value: property },
  value: {
    type: "literal",
    value,
    ...(language === undefined ? {} : { "xml:lang": language }),
  },
});

const party = (
  ticker: string,
  relation: string,
  iri: string,
  name: string,
  extra: {
    partyTicker?: string;
    partyAlias?: string;
    partyAmbiguousName?: string;
  } = {},
): SparqlBinding => ({
  ticker: { type: "literal", value: ticker },
  relation: { type: "uri", value: `${MP}${relation}` },
  party: { type: "uri", value: iri },
  partyName: { type: "literal", value: name },
  ...(extra.partyTicker === undefined
    ? {}
    : { partyTicker: { type: "literal", value: extra.partyTicker } }),
  ...(extra.partyAlias === undefined
    ? {}
    : { partyAlias: { type: "literal", value: extra.partyAlias } }),
  ...(extra.partyAmbiguousName === undefined
    ? {}
    : {
        partyAmbiguousName: {
          type: "literal",
          value: extra.partyAmbiguousName,
        },
      }),
});

const marketRow = (
  ticker: string,
  relation: string,
  iri: string,
  name: string,
  extra: Partial<
    Record<"itemNameId" | "description" | "status" | "issuer", string>
  > = {},
): SparqlBinding => ({
  ticker: { type: "literal", value: ticker },
  relation: { type: "uri", value: `${MP}${relation}` },
  item: { type: "uri", value: iri },
  itemName: { type: "literal", value: name },
  ...Object.fromEntries(
    Object.entries(extra).map(([key, value]) => [
      key,
      key === "status"
        ? { type: "uri", value: `${MP}${value}` }
        : { type: "literal", value },
    ]),
  ),
});

const classificationFacts = (ticker: string): SparqlBinding[] => [
  fact(ticker, `${MP}companyOverview`, "Overview in English.", "en"),
  fact(ticker, `${MP}businessOperation`, "Operation in English.", "en"),
  fact(
    ticker,
    `${MP}companyOverview`,
    "Ikhtisar dalam bahasa Indonesia.",
    "id",
  ),
  fact(
    ticker,
    `${MP}businessOperation`,
    "Operasi dalam bahasa Indonesia.",
    "id",
  ),
  fact(ticker, `${MP}sector`, "Consumer Cyclicals", "en"),
  fact(ticker, `${MP}sector`, "Barang Konsumen Primer", "id"),
  fact(ticker, `${MP}subSector`, "Restaurants", "en"),
  fact(ticker, `${MP}subSector`, "Restoran", "id"),
  fact(ticker, `${MP}industry`, "Cafes", "en"),
  fact(ticker, `${MP}industry`, "Kafe", "id"),
  fact(ticker, `${MP}subIndustry`, "Coffee Chains", "en"),
  fact(ticker, `${MP}subIndustry`, "Jaringan Kedai Kopi", "id"),
];

describe("mapOrganonTickerProfiles", () => {
  it("maps text fields by language and builds aliases from names, brands and subsidiaries", () => {
    const facts = [
      ...classificationFacts("ZZAF"),
      fact("ZZAF", RDFS_LABEL, "Contoh Satu Makmur"),
      fact("ZZAF", `${MP}legalName`, "PT Contoh Satu Makmur Tbk"),
      fact("ZZAF", ALTERNATIVE, "CSM"),
      fact("ZZAF", ALTERNATIVE, "Contoh Satu"),
    ];
    const parties = [
      party("ZZAF", "operatesBrand", "brand:mereksatu", "MerekSatu", {
        partyAlias: "MerekSatu Indonesia",
      }),
      party("ZZAF", "operatesBrand", "brand:merekdua", "MerekDua"),
      party("ZZAF", "parentOf", "company:zzag", "Contoh Dua Indonesia", {
        partyTicker: "ZZAG",
      }),
    ];

    const profile = mapOrganonTickerProfiles(facts, parties).get("ZZAF");

    expect(profile).toEqual({
      companyOverview: "Overview in English.",
      businessOperation: "Operation in English.",
      companyOverviewIndonesian: "Ikhtisar dalam bahasa Indonesia.",
      businessOperationIndonesian: "Operasi dalam bahasa Indonesia.",
      sectorIndonesian: "Barang Konsumen Primer",
      sectorEnglish: "Consumer Cyclicals",
      subSectorIndonesian: "Restoran",
      subSectorEnglish: "Restaurants",
      industryIndonesian: "Kafe",
      industryEnglish: "Cafes",
      subIndustryIndonesian: "Jaringan Kedai Kopi",
      subIndustryEnglish: "Coffee Chains",
      aliases: [
        "ZZAF",
        "Contoh Satu Makmur",
        "PT Contoh Satu Makmur Tbk",
        "Contoh Satu",
        "CSM",
        "MerekDua",
        "MerekSatu",
        "MerekSatu Indonesia",
        "Contoh Dua Indonesia",
      ],
      names: [
        "Contoh Satu Makmur",
        "PT Contoh Satu Makmur Tbk",
        "Contoh Satu",
        "CSM",
      ],
      brands: ["MerekDua", "MerekSatu"],
      subsidiaries: ["Contoh Dua Indonesia"],
      ambiguousNames: [],
      competitors: [],
      regulators: [],
      commodities: [],
      regulations: [],
    });
  });

  it("collects the ambiguous names of the company and of its brands", () => {
    const facts = [
      fact("ZZAH", RDFS_LABEL, "Contoh Alam Resources and Technology"),
      fact("ZZAH", `${MP}ambiguousName`, "CART"),
    ];
    const parties = [
      party("ZZAH", "operatesBrand", "brand:teman", "Teman", {
        partyAmbiguousName: "Teman",
      }),
      party("ZZAH", "operatesBrand", "brand:merektiga", "MerekTiga"),
    ];

    const profile = mapOrganonTickerProfiles(facts, parties).get("ZZAH");

    expect(profile?.ambiguousNames).toEqual(["CART", "Teman"]);
    expect(profile?.brands).toEqual(["MerekTiga", "Teman"]);
  });

  it("never names a regulator as a brand or subsidiary of the issuer", () => {
    const facts = [fact("ZZAJ", RDFS_LABEL, "Telekom Contoh")];
    const parties = [
      party("ZZAJ", "regulatedBy", "regulator:okc", "OKC", {
        partyAlias: "Otoritas Keuangan Contoh",
      }),
      party(
        "ZZAJ",
        "parentOf",
        "regulator:okc-twin",
        "Otoritas Keuangan Contoh",
      ),
      party("ZZAJ", "operatesBrand", "regulator:okc", "OKC"),
      party("ZZAJ", "parentOf", "company:anak", "Anak Contoh"),
      party("ZZAJ", "operatesBrand", "brand:merekempat", "MerekEmpat"),
    ];

    const profile = mapOrganonTickerProfiles(facts, parties).get("ZZAJ");

    expect(profile?.aliases).toEqual([
      "ZZAJ",
      "Telekom Contoh",
      "MerekEmpat",
      "Anak Contoh",
    ]);
    expect(profile?.brands).toEqual(["MerekEmpat"]);
    expect(profile?.subsidiaries).toEqual(["Anak Contoh"]);
    expect(profile?.regulators).toEqual([
      { name: "OKC", aliases: ["Otoritas Keuangan Contoh"] },
    ]);
  });

  it("lists produced commodities before inputs and the most specific regulations first, leaving out revoked ones", () => {
    const facts = [
      fact("ZZAA", RDFS_LABEL, "Contoh Tiga Indonesia"),
      fact("ZZAD", RDFS_LABEL, "Contoh Empat"),
    ];
    const market = [
      marketRow("ZZAA", "usesCommodity", `${MP}CommodityDiesel`, "Diesel"),
      marketRow("ZZAA", "producesCommodity", `${MP}CommodityCoal`, "Coal", {
        itemNameId: "Batu bara",
      }),
      marketRow("ZZAA", "boundBy", "rule:dhe", "PP 8/2025 (DHE SDA)", {
        description: "Export proceeds retention.",
        status: "RegulationStatusInForce",
        issuer: "BSC",
      }),
      marketRow("ZZAD", "boundBy", "rule:dhe", "PP 8/2025 (DHE SDA)", {
        status: "RegulationStatusInForce",
      }),
      marketRow("ZZAA", "boundBy", "rule:dmo", "Kepmen Kemcon 399.K/2023", {
        description: "Domestic market obligation for coal.",
        status: "RegulationStatusInForce",
        issuer: "Kemcon",
      }),
      marketRow("ZZAA", "boundBy", "rule:old", "Permen Kemcon 10/2023", {
        status: "RegulationStatusRevoked",
        issuer: "Kemcon",
      }),
    ];

    const profile = mapOrganonTickerProfiles(facts, [], market).get("ZZAA");

    expect(profile?.commodities).toEqual([
      { name: "Coal", nameIndonesian: "Batu bara", relation: "produces" },
      { name: "Diesel", nameIndonesian: "", relation: "uses" },
    ]);
    expect(profile?.regulations).toEqual([
      {
        name: "Kepmen Kemcon 399.K/2023",
        description: "Domestic market obligation for coal.",
        issuer: "Kemcon",
        status: "in force",
      },
      {
        name: "PP 8/2025 (DHE SDA)",
        description: "Export proceeds retention.",
        issuer: "BSC",
        status: "in force",
      },
    ]);
  });

  it("uses empty text for a missing value and drops repeated aliases ignoring case", () => {
    const facts = [
      fact("ZZAC", RDFS_LABEL, "Contoh Lima Indonesia"),
      fact("ZZAC", ALTERNATIVE, "contoh lima indonesia"),
      fact("ZZAC", ALTERNATIVE, "MerekEmpat Coffee"),
    ];

    const profile = mapOrganonTickerProfiles(facts, []).get("ZZAC");

    expect(profile?.companyOverview).toBe("");
    expect(profile?.companyOverviewIndonesian).toBe("");
    expect(profile?.sectorIndonesian).toBe("");
    expect(profile?.aliases).toEqual([
      "ZZAC",
      "Contoh Lima Indonesia",
      "MerekEmpat Coffee",
    ]);
  });

  it("orders competitors primary first, then by how many issuers list them, and adds their ticker as an alias", () => {
    const facts = ["ZZAC", "ZZAE", "ZZAI"].flatMap(classificationFacts);
    const parties = [
      party("ZZAC", "competesWith", "company:zzaf", "Contoh Satu Makmur", {
        partyTicker: "ZZAF",
        partyAlias: "CSM",
      }),
      party("ZZAC", "competesWith", "brand:mereklima", "Kopi MerekLima"),
      party("ZZAC", "competesWith", "brand:merekenam", "MerekEnam Coffee"),
      party("ZZAC", "competesWith", "company:zzac", "Contoh Lima Indonesia", {
        partyTicker: "ZZAC",
      }),
      party("ZZAC", "primaryCompetitor", "brand:merekenam", "MerekEnam Coffee"),
      party("ZZAE", "competesWith", "brand:mereklima", "Kopi MerekLima"),
      party("ZZAI", "competesWith", "brand:mereklima", "Kopi MerekLima"),
      party("ZZAI", "competesWith", "company:zzaf", "Contoh Satu Makmur", {
        partyTicker: "ZZAF",
      }),
    ];

    const competitors = mapOrganonTickerProfiles(facts, parties).get(
      "ZZAC",
    )?.competitors;

    expect(competitors).toEqual([
      { name: "MerekEnam Coffee", aliases: [] },
      { name: "Kopi MerekLima", aliases: [] },
      { name: "Contoh Satu Makmur", aliases: ["ZZAF", "CSM"] },
    ]);
  });

  it("orders regulators from the most specific to the one that covers every issuer", () => {
    const facts = ["ZZAC", "ZZAB"].flatMap(classificationFacts);
    const parties = [
      party("ZZAC", "regulatedBy", "regulator:okc", "OKC", {
        partyAlias: "Otoritas Contoh",
      }),
      party("ZZAC", "regulatedBy", "regulator:okc", "OKC", {
        partyAlias: "Example Services Authority",
      }),
      party("ZZAC", "regulatedBy", "regulator:badan-contoh", "Badan Contoh"),
      party("ZZAB", "regulatedBy", "regulator:okc", "OKC"),
    ];

    const regulators = mapOrganonTickerProfiles(facts, parties).get(
      "ZZAC",
    )?.regulators;

    expect(regulators).toEqual([
      { name: "Badan Contoh", aliases: [] },
      {
        name: "OKC",
        aliases: ["Example Services Authority", "Otoritas Contoh"],
      },
    ]);
  });

  it("gives the same profile when Organon returns the rows in another order", () => {
    const facts = ["ZZAC", "ZZAE"].flatMap(classificationFacts);
    const parties = [
      party("ZZAC", "competesWith", "brand:a", "Alpha Coffee"),
      party("ZZAC", "competesWith", "brand:b", "Beta Coffee"),
      party("ZZAE", "competesWith", "brand:b", "Beta Coffee"),
      party("ZZAC", "regulatedBy", "regulator:badan-contoh", "Badan Contoh"),
    ];

    const forward = mapOrganonTickerProfiles(facts, parties).get("ZZAC");
    const reversed = mapOrganonTickerProfiles(
      [...facts].reverse(),
      [...parties].reverse(),
    ).get("ZZAC");

    expect(reversed).toEqual(forward);
  });

  it("leaves out a ticker that only has party rows", () => {
    const parties = [party("GHOST", "competesWith", "brand:a", "Alpha Coffee")];

    expect(mapOrganonTickerProfiles([], parties).has("GHOST")).toBe(false);
  });
});

describe("loadOrganonTickerProfiles", () => {
  it("runs every query and maps their rows", async () => {
    const runSparql = vi.fn(async (query: string) =>
      query === COMPANY_FACTS_QUERY
        ? classificationFacts("ZZAF")
        : query === LINKED_PARTIES_QUERY
          ? [party("ZZAF", "regulatedBy", "regulator:okc", "OKC")]
          : [],
    );

    const profiles = await loadOrganonTickerProfiles(runSparql);

    expect(runSparql).toHaveBeenCalledTimes(3);
    expect(profiles.get("ZZAF")?.regulators).toEqual([
      { name: "OKC", aliases: [] },
    ]);
  });

  it("fails when Organon returns no profile at all", async () => {
    await expect(loadOrganonTickerProfiles(async () => [])).rejects.toThrow(
      "Organon returned no ticker profiles",
    );
  });

  it("keeps every query under Organon's length limit and loads every ticker", () => {
    for (const query of [
      COMPANY_FACTS_QUERY,
      LINKED_PARTIES_QUERY,
      MARKET_CONTEXT_QUERY,
    ]) {
      expect(query.length).toBeLessThan(MAX_SPARQL_QUERY_LENGTH);
      expect(query).not.toContain("VALUES ?ticker");
    }
  });
});

describe("compareText", () => {
  it("compares ignoring case first and then by the raw text", () => {
    const sorted = ["beta", "Alpha", "alpha", "Beta"].sort(compareText);

    expect(sorted).toEqual(["Alpha", "alpha", "Beta", "beta"]);
  });
});
