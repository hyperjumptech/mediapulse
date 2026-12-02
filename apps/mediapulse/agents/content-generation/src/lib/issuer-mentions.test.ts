import { describe, expect, it } from "vitest";

import {
  issuerMentions,
  issuerNamesFrom,
  mentionsIssuer,
} from "./issuer-mentions.js";

describe("issuerNamesFrom", () => {
  it("collects the symbol, the name, and the curated aliases once each", () => {
    // Setup
    const names = issuerNamesFrom({
      symbol: "ZZAA",
      name: "Contoh Satu Tbk",
      aliases: [
        "ZZAA",
        "Grup Contoh Energy",
        "Contoh Satu",
        "PT Contoh Satu Tbk",
      ],
    });

    // Assert
    expect(names).toEqual([
      "ZZAA",
      "Contoh Satu Tbk",
      "Grup Contoh Energy",
      "Contoh Satu",
      "PT Contoh Satu Tbk",
    ]);
  });

  it("drops a single-word name too short to identify anything", () => {
    // Setup
    const names = issuerNamesFrom({ symbol: "AB", name: "AB Holdings Tbk" });

    // Assert
    expect(names).toEqual(["AB Holdings Tbk"]);
  });

  it("returns nothing when the issuer has no usable name", () => {
    // Setup
    const names = issuerNamesFrom({ symbol: "  ", aliases: [] });

    // Assert
    expect(names).toEqual([]);
  });
});

describe("issuerMentions", () => {
  it("finds the issuer inside a multi-company feature", () => {
    // Setup
    const article =
      "Melalui salah satu pilar usahanya, PT Contoh Satu Tbk (ZZAA), " +
      "perseroan berekspansi dari sebelumnya bisnis di sektor migas ke infrastruktur digital.";
    const names = issuerNamesFrom({
      symbol: "ZZAA",
      name: "Contoh Satu Tbk",
      aliases: ["Contoh Satu"],
    });

    // Assert
    expect(issuerMentions(article, names)).toContain("ZZAA");
    expect(issuerMentions(article, names)).toContain("Contoh Satu");
  });

  it("matches an all-caps symbol only when the text writes it in caps", () => {
    // Setup
    const names = issuerNamesFrom({ symbol: "ZZAB" });

    // Assert
    expect(mentionsIssuer("Pelanggan mengeluh soal zzab kantor.", names)).toBe(
      false,
    );
    expect(mentionsIssuer("ZZAB membukukan laba bersih.", names)).toBe(true);
  });

  it("matches a mixed-case name whatever case the text uses", () => {
    // Setup
    const names = issuerNamesFrom({ name: "Contoh Satu Tbk" });

    // Assert
    expect(mentionsIssuer("contoh satu tbk naik", names)).toBe(true);
  });

  it("tolerates a line break between the words of a name", () => {
    // Setup
    const names = issuerNamesFrom({ name: "Contoh Dua" });

    // Assert
    expect(mentionsIssuer("PT Contoh\nDua Tbk", names)).toBe(true);
  });

  it("refuses a name buried inside a longer word", () => {
    // Setup
    const names = issuerNamesFrom({ symbol: "ZZAC" });

    // Assert
    expect(
      mentionsIssuer("Perusahaan ZZACX mengumumkan ekspansi.", names),
    ).toBe(false);
  });

  it("reports no mention when the article never names the issuer", () => {
    // Setup
    const names = issuerNamesFrom({ symbol: "ZZAA", name: "Contoh Satu" });

    // Assert
    expect(
      issuerMentions("MerekSatu diluncurkan oleh Contoh Tiga.", names),
    ).toEqual([]);
  });
});
