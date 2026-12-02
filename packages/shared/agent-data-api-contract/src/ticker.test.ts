/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import { getTickerQuerySchema, getTickerResponseSchema } from "./ticker.js";

describe("getTickerQuerySchema", () => {
  it("requires a non-empty tickerId", () => {
    // Act
    const parsed = getTickerQuerySchema.parse({
      tickerId: "11111111-1111-4111-a111-111111111111",
    });

    // Assert
    expect(parsed.tickerId).toBe("11111111-1111-4111-a111-111111111111");
  });
});

describe("getTickerResponseSchema", () => {
  it("accepts a ticker payload with aliases, business context, and peers", () => {
    // Act
    const parsed = getTickerResponseSchema.parse({
      id: "11111111-1111-4111-a111-111111111111",
      symbol: "ZZAA",
      name: "Bank Contoh Satu Tbk",
      aliases: ["BCS", "Bank Contoh Satu"],
      sector: "Keuangan",
      industry: "Perbankan",
      subSector: "Bank",
      subIndustry: "Bank",
      businessActivity: "Jasa Perbankan",
      peers: [{ symbol: "ZZAB", name: "Bank Contoh Dua Tbk" }],
    });

    // Assert
    expect(parsed.aliases).toEqual(["BCS", "Bank Contoh Satu"]);
    expect(parsed.sector).toBe("Keuangan");
    expect(parsed.industry).toBe("Perbankan");
    expect(parsed.businessActivity).toBe("Jasa Perbankan");
    expect(parsed.peers).toEqual([
      { symbol: "ZZAB", name: "Bank Contoh Dua Tbk" },
    ]);
  });
});
