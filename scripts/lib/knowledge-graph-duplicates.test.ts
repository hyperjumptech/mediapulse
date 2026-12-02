import { describe, expect, it } from "vitest";

import {
  acronymOf,
  collectInstances,
  coreName,
  findDuplicateCandidates,
  findEventGroups,
  regulationKey,
  smallClasses,
} from "./knowledge-graph-duplicates.mjs";

const MP = "https://mediapulse.hyperjump.tech/ontology#";
const ID = "https://mediapulse.hyperjump.tech/id/";

type Fixture = {
  id: string;
  label: string;
  classes: string[];
  names?: string[];
  ticker?: string;
};

const graphOf = (fixtures: Fixture[]) =>
  collectInstances({
    labelRows: fixtures.flatMap((fixture) =>
      fixture.classes.map((className) => ({
        s: { value: `${ID}${fixture.id}` },
        class: { value: `${MP}${className}` },
        label: { value: fixture.label },
      })),
    ),
    nameRows: fixtures.flatMap((fixture) => [
      ...(fixture.names ?? []).map((name) => ({
        s: { value: `${ID}${fixture.id}` },
        p: { value: "http://purl.org/dc/terms/alternative" },
        name: { value: name },
      })),
      ...(fixture.ticker
        ? [
            {
              s: { value: `${ID}${fixture.id}` },
              p: { value: `${MP}ticker` },
              name: { value: fixture.ticker },
            },
          ]
        : []),
    ]),
  });

const pairsOf = (candidates: ReturnType<typeof findDuplicateCandidates>) =>
  candidates.map(({ a, b }) => [a.label, b.label].sort().join(" = ")).sort();

describe("name helpers", () => {
  it("drops legal words so a company matches its legal name", () => {
    // Act
    const name = coreName("PT Contoh Satu Tbk.");

    // Assert
    expect(name).toBe("contoh satu");
  });

  it("builds an acronym from the words that carry meaning", () => {
    // Act
    const acronym = acronymOf("Otoritas Keuangan Contoh");

    // Assert
    expect(acronym).toBe("okc");
  });

  it("gives a regulation the same key however its number is written", () => {
    // Act
    const short = regulationKey("UU No. 4 Tahun 2023");
    const long = regulationKey("Undang-Undang Nomor 4 Tahun 2023");

    // Assert
    expect(short).toBe("uu 4 2023");
    expect(long).toBe(short);
  });
});

describe("findDuplicateCandidates", () => {
  it("pairs a regulator with its acronym and a government body sharing a label", () => {
    // Arrange
    const instances = graphOf([
      { id: "okc", label: "OKC", classes: ["Regulator"] },
      {
        id: "okc-long",
        label: "Otoritas Keuangan Contoh",
        classes: ["Regulator"],
      },
      { id: "badan-r", label: "Badan Contoh", classes: ["Regulator"] },
      { id: "badan-g", label: "Badan Contoh", classes: ["GovernmentBody"] },
    ]);

    // Act
    const candidates = findDuplicateCandidates({ instances });

    // Assert
    expect(pairsOf(candidates)).toEqual([
      "Badan Contoh = Badan Contoh",
      "OKC = Otoritas Keuangan Contoh",
    ]);
  });

  it("skips an acronym shared by companies that is no one's label", () => {
    // Arrange
    const instances = graphOf([
      {
        id: "a",
        label: "Contoh Tiga",
        classes: ["Company"],
        names: ["KCS"],
      },
      {
        id: "b",
        label: "Karya Contoh Sejahtera",
        classes: ["Company"],
        names: ["KCS"],
      },
      { id: "c", label: "Bintang Sinar Contoh", classes: ["Company"] },
      { id: "d", label: "BSC", classes: ["Regulator"] },
    ]);

    // Act
    const candidates = findDuplicateCandidates({ instances });

    // Assert
    expect(candidates).toEqual([]);
  });

  it("pairs a company stub with the listed company that carries its name", () => {
    // Arrange
    const instances = graphOf([
      {
        id: "zzaa",
        label: "Contoh Dua",
        classes: ["ListedCompany"],
        names: ["Contoh Dua Digital"],
        ticker: "ZZAA",
      },
      { id: "stub", label: "Contoh Dua Digital", classes: ["Company"] },
    ]);

    // Act
    const candidates = findDuplicateCandidates({ instances });

    // Assert
    expect(pairsOf(candidates)).toEqual(["Contoh Dua = Contoh Dua Digital"]);
    expect(candidates[0]?.reasons).toEqual(["same name: contoh dua digital"]);
  });

  it("never pairs two listed companies, a brand with a company, or a group with a company", () => {
    // Arrange
    const instances = graphOf([
      {
        id: "zzab",
        label: "Contoh Empat Resources",
        classes: ["ListedCompany"],
        names: ["Sumber Contoh"],
        ticker: "ZZAB",
      },
      {
        id: "zzac",
        label: "Sumber Contoh Andalan",
        classes: ["ListedCompany"],
        names: ["Sumber Contoh"],
        ticker: "ZZAC",
      },
      { id: "brand", label: "MerekSatu", classes: ["Brand"] },
      { id: "company", label: "MerekSatu", classes: ["Company"] },
      { id: "group", label: "Grup Contoh", classes: ["BusinessGroup"] },
      { id: "grup-contoh", label: "Grup Contoh", classes: ["Company"] },
    ]);

    // Act
    const candidates = findDuplicateCandidates({ instances });

    // Assert
    expect(candidates).toEqual([]);
  });

  it("leaves out pairs already linked as the same or as different things", () => {
    // Arrange
    const instances = graphOf([
      { id: "bsc", label: "BSC", classes: ["Regulator"] },
      {
        id: "bank",
        label: "Bank Sentral Contoh",
        classes: ["Regulator"],
        names: ["BSC"],
      },
      {
        id: "kemen",
        label: "Kemcon",
        classes: ["Regulator"],
        names: ["Kementerian Contoh"],
      },
      {
        id: "kementerian",
        label: "Kementerian Contoh",
        classes: ["GovernmentBody"],
      },
      { id: "sample", label: "Sample Corp", classes: ["Company"] },
      {
        id: "example",
        label: "Example Holdings",
        classes: ["Company"],
        names: ["Sample Corp"],
      },
    ]);

    // Act
    const candidates = findDuplicateCandidates({
      instances,
      sameAsPairs: [
        [`${ID}bsc`, `${ID}bank`],
        [`${ID}kemen`, `${ID}kementerian`],
      ],
      differentFromPairs: [[`${ID}example`, `${ID}sample`]],
    });

    // Assert
    expect(candidates).toEqual([]);
  });

  it("pairs people when the shorter name has at least two words inside the longer", () => {
    // Arrange
    const instances = graphOf([
      { id: "andi", label: "Andi Contoh", classes: ["Person"] },
      { id: "andi-full", label: "Andi Sampel Contoh", classes: ["Person"] },
      { id: "budi", label: "Budi", classes: ["Person"] },
      {
        id: "budi-full",
        label: "Budi Citra Sampel",
        classes: ["Person"],
      },
    ]);

    // Act
    const candidates = findDuplicateCandidates({ instances });

    // Assert
    expect(pairsOf(candidates)).toEqual(["Andi Contoh = Andi Sampel Contoh"]);
  });

  it("pairs two roles of one person at organizations linked as the same", () => {
    // Arrange
    const instances = graphOf([
      {
        id: "m1",
        label: "Citra Contoh, Minister at Kemcon",
        classes: ["Membership"],
      },
      {
        id: "m2",
        label: "Citra Contoh, Minister at Kementerian Contoh",
        classes: ["Membership"],
      },
    ]);

    // Act
    const candidates = findDuplicateCandidates({
      instances,
      sameAsPairs: [[`${ID}kemen`, `${ID}kementerian`]],
      memberships: [
        { iri: `${ID}m1`, member: `${ID}citra`, organization: `${ID}kemen` },
        {
          iri: `${ID}m2`,
          member: `${ID}citra`,
          organization: `${ID}kementerian`,
        },
      ],
    });

    // Assert
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.reasons[0]).toMatch(/^same person and organization/);
  });
});

describe("findEventGroups", () => {
  it("groups one party's deals in one year unless they are already linked", () => {
    // Arrange
    const instances = graphOf([
      {
        id: "zzad",
        label: "Contoh Enam",
        classes: ["ListedCompany"],
        ticker: "ZZAD",
      },
      {
        id: "rights",
        label: "Contoh Enam rights issue, 2026",
        classes: ["CorporateAction"],
      },
      {
        id: "rights-2",
        label: "Contoh Enam rights issue PMHMETD I, 2026",
        classes: ["CorporateAction"],
      },
      {
        id: "loan",
        label: "Contoh Enam loan, 2026",
        classes: ["CorporateAction"],
      },
      {
        id: "loan-2",
        label: "Contoh Enam shareholder loan facility, 2026",
        classes: ["CorporateAction"],
      },
    ]);

    // Act
    const groups = findEventGroups({
      instances,
      sameAsPairs: [[`${ID}rights`, `${ID}rights-2`]],
    });

    // Assert
    expect(groups).toEqual([
      {
        key: "Contoh Enam, 2026",
        labels: [
          "Contoh Enam loan, 2026",
          "Contoh Enam rights issue PMHMETD I, 2026 (+1 linked)",
          "Contoh Enam shareholder loan facility, 2026",
        ],
      },
    ]);
  });
});

describe("smallClasses", () => {
  it("lists every class with few instances, with their other names", () => {
    // Arrange
    const instances = graphOf([
      {
        id: "jateng",
        label: "Jawa Tengah",
        classes: ["Place"],
        names: ["Central Java"],
      },
      { id: "central", label: "Central Java", classes: ["Place"] },
    ]);

    // Act
    const classes = smallClasses(instances);

    // Assert
    expect(classes).toEqual([
      {
        className: "Place",
        labels: ["Central Java", "Jawa Tengah (Central Java)"],
      },
    ]);
  });
});
