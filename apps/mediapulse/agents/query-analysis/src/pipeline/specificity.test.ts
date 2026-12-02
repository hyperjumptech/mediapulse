/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import { isVagueQuery, type QuerySubject } from "./specificity";

const issuer: QuerySubject = {
  symbol: "ZZAA",
  name: "PT Mitra Contoh Satu Tbk",
  aliases: ["MCS"],
  sectorTerms: ["Ritel Khusus", "Ritel Pakaian & Tekstil", "Perdagangan Umum"],
};

describe("isVagueQuery", () => {
  it.each([
    "ZZAA",
    "Cultural Resurgence",
    "Cultural Titans",
    "Contrarian Signals",
  ])("flags %s", (text) => {
    expect(isVagueQuery(text, issuer)).toBe(true);
  });

  it.each([
    "PT Mitra Contoh Satu Tbk",
    "ZZAA acquisition",
    "saham ZZAA target harga",
    "Contoh gerai baru",
    "ritel pakaian Indonesia konsolidasi",
    "Indonesia consumer spending retail demand",
  ])("keeps %s", (text) => {
    expect(isVagueQuery(text, issuer)).toBe(false);
  });

  it("does not treat a generic name token as an anchor on its own", () => {
    expect(isVagueQuery("mitra strategis global", issuer)).toBe(true);
  });

  it("treats an empty query as vague", () => {
    expect(isVagueQuery("   ", issuer)).toBe(true);
  });
});
