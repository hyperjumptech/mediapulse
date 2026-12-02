/** @vitest-environment node */
import { describe, expect, it } from "vitest";

import type { AnalysisTickerContext } from "@workspace/agent-data-api-contract";

import { textNamesIssuer, titleNamesIssuer } from "./title-names-issuer.js";

const ticker = (
  overrides: Partial<AnalysisTickerContext>,
): AnalysisTickerContext => ({
  symbol: "ZZAA",
  name: "PT Bank Contoh Satu Tbk",
  sector: null,
  industry: null,
  subIndustry: null,
  businessActivity: null,
  aliases: [],
  competitors: [],
  regulators: [],
  ...overrides,
});

describe("titleNamesIssuer", () => {
  it("matches a brand alias that is not the registered name", () => {
    const bankIssuer = ticker({
      aliases: [
        "ZZAA",
        "Grup Contoh Niaga",
        "Bank Contoh Satu",
        "Bank Contoh Satu Indonesia",
      ],
    });

    expect(
      titleNamesIssuer(
        "Dorong Kinerja, Bank Contoh Satu Genjot Literasi Keuangan Digital",
        bankIssuer,
      ),
    ).toBe(true);
  });

  it("matches a bracketed ticker symbol", () => {
    const miningIssuer = ticker({
      symbol: "ZZAB",
      name: "Contoh Dua Tambang Tbk.",
      aliases: ["ZZAB", "Contoh Dua", "MerekDua"],
    });

    expect(
      titleNamesIssuer(
        "Contoh Dua (ZZAB) Cetak Kinerja Operasional Ciamik di Semester I-2026",
        miningIssuer,
      ),
    ).toBe(true);
  });

  it("matches a bare uppercase symbol in the headline", () => {
    const coffeeIssuer = ticker({
      symbol: "ZZAC",
      name: "PT MerekSatu Kopi Indonesia Tbk",
      aliases: ["ZZAC", "MerekSatu Coffee", "MerekSatu Kopi Indonesia"],
    });

    expect(
      titleNamesIssuer(
        "ZZAC Tunda Ekspansi di Singapura, Ongkos Mahal",
        coffeeIssuer,
      ),
    ).toBe(true);
  });

  it("does not match a different company that merely shares the symbol's letters", () => {
    const lookalikeIssuer = ticker({
      symbol: "ZZAD",
      name: "PT Contoh Empat Tbk.",
      aliases: ["ZZAD", "Contoh Empat"],
    });

    expect(
      titleNamesIssuer(
        "Laba PT Zzad Sampel (ZZAE) Berbalik Positif, Penjualan Melonjak 121,5 Persen",
        lookalikeIssuer,
      ),
    ).toBe(false);
  });

  it("does not match a symbol embedded in a longer word", () => {
    const bankIssuer = ticker({ aliases: ["ZZAA"] });

    expect(
      titleNamesIssuer("ZZAAINDUSTRI tumbuh pesat tahun ini", bankIssuer),
    ).toBe(false);
  });

  it("does not match a competitor headline", () => {
    const bankIssuer = ticker({ aliases: ["ZZAA", "Bank Contoh Satu"] });

    expect(
      titleNamesIssuer(
        "Net Profit of Bank Contoh Tiga Rises to Rp 294.85 Billion",
        bankIssuer,
      ),
    ).toBe(false);
  });

  it("returns false without ticker context", () => {
    expect(titleNamesIssuer("Bank Contoh Satu posts Q2 profit", null)).toBe(
      false,
    );
  });
});

describe("textNamesIssuer", () => {
  it("matches an alias that appears only in the body", () => {
    const bankIssuer = ticker({
      aliases: [
        "ZZAA",
        "Grup Contoh Niaga",
        "Bank Contoh Satu",
        "Bank Contoh Satu Indonesia",
      ],
    });

    expect(
      textNamesIssuer(
        "Digital lending grows\nThe report singles out Bank Contoh Satu as the fastest grower.",
        bankIssuer,
      ),
    ).toBe(true);
  });

  it("does not match a parent company named without the issuer", () => {
    const bankIssuer = ticker({
      aliases: [
        "ZZAA",
        "Grup Contoh Niaga",
        "Bank Contoh Satu",
        "Bank Contoh Satu Indonesia",
      ],
    });

    expect(
      textNamesIssuer(
        "Hadir Serentak di 131 Lokasi, Grup Contoh KKB National Expo Raih Rekor Nasional\nGrup Contoh menggelar expo serentak di 131 lokasi dan meraih rekor nasional.",
        bankIssuer,
      ),
    ).toBe(false);
  });

  it("does not match a competitor named without the issuer", () => {
    const telecomIssuer = ticker({
      symbol: "ZZAF",
      name: "PT Contoh Lima (Persero) Tbk",
      aliases: ["ZZAF", "MerekLima", "Contoh Lima Seluler", "Contoh Lima"],
    });

    expect(
      textNamesIssuer(
        "Contoh Enam Bidik Pendapatan AI Neocloud US$100 Juta pada 2026",
        telecomIssuer,
      ),
    ).toBe(false);
  });

  it("returns false for empty text", () => {
    expect(
      textNamesIssuer("   ", ticker({ aliases: ["Bank Contoh Satu"] })),
    ).toBe(false);
  });
});
