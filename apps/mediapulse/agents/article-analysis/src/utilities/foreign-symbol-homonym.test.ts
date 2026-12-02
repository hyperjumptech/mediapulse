import { describe, expect, it } from "vitest";

import { namesForeignSymbolHomonym } from "./foreign-symbol-homonym.js";
import type { AnalysisTickerContext } from "@workspace/agent-data-api-contract";

const ticker = (
  overrides: Partial<AnalysisTickerContext> = {},
): AnalysisTickerContext =>
  ({
    symbol: "ZZAA",
    name: "PT Contoh Satu Indonesia Tbk",
    aliases: [],
    ...overrides,
  }) as AnalysisTickerContext;

describe("namesForeignSymbolHomonym", () => {
  it("flags a symbol qualified by a foreign exchange", () => {
    const text =
      "ZZAA officer exercises PSUs, withholds shares for tax. Sample Cloud (NASDAQ: ZZAA) officer vests performance units.";

    expect(namesForeignSymbolHomonym(text, ticker())).toBe(true);
  });

  it("flags a symbol qualified by a foreign exchange with no space", () => {
    const text =
      "Sample Cloud Solutions (NASDAQ:ZZAA) Given New $45.00 Price Target at Example Research";

    expect(namesForeignSymbolHomonym(text, ticker())).toBe(true);
  });

  it("flags a symbol bound to a name carrying a foreign corporate designator", () => {
    const text =
      "ZZAA Q1 2026 Earnings: EPS Beats Estimates by 7.4%. Sample Cloud Solutions Inc. (ZZAA) reported first-quarter 2026 earnings per share of $1.52.";

    expect(namesForeignSymbolHomonym(text, ticker())).toBe(true);
  });

  it("does not flag the issuer's own Indonesian name binding", () => {
    const text =
      "PT Contoh Satu Indonesia Tbk (ZZAA) mencatat kenaikan penjualan kabel serat optik pada semester I 2026.";

    expect(namesForeignSymbolHomonym(text, ticker())).toBe(false);
  });

  it("does not flag a bare symbol mention with no company binding", () => {
    const text =
      "Produsen alat kelistrikan lokal termasuk ZZAA menghadapi tekanan impor dari kawasan ekonomi khusus.";

    expect(namesForeignSymbolHomonym(text, ticker())).toBe(false);
  });

  it("does not flag the issuer's own exchange", () => {
    const text = "Saham IDX: ZZAA ditutup menguat pada perdagangan hari ini.";

    expect(namesForeignSymbolHomonym(text, ticker())).toBe(false);
  });

  it("does not flag a foreign exchange qualifying some other symbol", () => {
    const text =
      "Example Chips (NASDAQ: ZZAB) memasok GPU untuk pusat data baru, sementara ZZAA memasok kabelnya.";

    expect(namesForeignSymbolHomonym(text, ticker())).toBe(false);
  });

  it("does not flag when the ticker context is absent", () => {
    const text = "Sample Cloud Solutions Inc. (ZZAA) reported earnings.";

    expect(namesForeignSymbolHomonym(text, null)).toBe(false);
  });

  it("does not flag an empty text", () => {
    expect(namesForeignSymbolHomonym("   ", ticker())).toBe(false);
  });

  it("ignores a symbol too short or too long to be a home-exchange listing", () => {
    const text = "Something Inc. (VERYLONGSYM) reported earnings.";

    expect(
      namesForeignSymbolHomonym(text, ticker({ symbol: "VERYLONGSYM" })),
    ).toBe(false);
  });

  it("flags a Group designator binding for a four-letter issuer symbol", () => {
    const text = "Example Holdings Group (XYZ: ZZAC) lifted its dividend.";

    expect(namesForeignSymbolHomonym(text, ticker({ symbol: "ZZAC" }))).toBe(
      true,
    );
  });
});
