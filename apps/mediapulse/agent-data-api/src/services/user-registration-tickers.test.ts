/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";

vi.mock("@mediapulse/database", () => ({
  prisma: {
    ticker: {
      findMany: vi.fn(),
    },
  },
}));

import { listTickersForUserRegistration } from "./user-registration-tickers.js";

describe("listTickersForUserRegistration", () => {
  it("returns mapped tickers ordered by delegate results", async () => {
    const findMany = vi.fn().mockResolvedValue([
      { symbol: "ZZAA", name: "Contoh Satu Tbk" },
      { symbol: "ZZAB", name: "Contoh Dua Tbk" },
    ]);

    const result = await listTickersForUserRegistration({
      findMany,
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: { symbol: true, name: true },
        orderBy: { symbol: "asc" },
      }),
    );
    expect(result.tickers).toEqual([
      { symbol: "ZZAA", name: "Contoh Satu Tbk" },
      { symbol: "ZZAB", name: "Contoh Dua Tbk" },
    ]);
  });

  it("returns an empty list when the database has no tickers", async () => {
    const findMany = vi.fn().mockResolvedValue([]);

    const result = await listTickersForUserRegistration({ findMany });

    expect(result.tickers).toEqual([]);
  });
});
