/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import { quotedLevelDate } from "./claim-date";

describe("quotedLevelDate", () => {
  it.each([
    [
      "Contoh Satu Gold Price at Contoh Dua August 29, 2026, Check the Latest Details",
      "2026-08-29",
    ],
    [
      "Harga Emas Contoh Satu di Contoh Dua 29 Agustus 2026, Cek Rinciannya",
      "2026-08-29",
    ],
    [
      "Kurs Dolar AS di Contoh Tiga, Contoh Empat, Contoh Lima & Contoh Enam Hari Ini, 3 September 2026",
      "2026-09-03",
    ],
  ])("reads the quoted date from %s", (title, expected) => {
    expect(quotedLevelDate(title)?.toISOString().slice(0, 10)).toBe(expected);
  });

  it("ignores a dated corporate action, which states no level", () => {
    expect(
      quotedLevelDate(
        "Contoh Tujuh Prepares Rp 500 Billion Stock Buyback Starting September 4, 2026",
      ),
    ).toBeNull();
  });

  it("ignores a headline that quotes neither a level nor a date", () => {
    expect(
      quotedLevelDate(
        "Contoh Delapan Prepares to Operate 3 HPAL Nickel Smelters",
      ),
    ).toBeNull();
  });

  it("ignores a dated headline that quotes no level", () => {
    expect(
      quotedLevelDate(
        "Contoh Delapan Opens National Job Vacancies on 8 September 2026",
      ),
    ).toBeNull();
  });

  it("ignores a level with no date", () => {
    expect(
      quotedLevelDate("Harga Batu Bara Acuan Naik ke US$126,87 per Ton"),
    ).toBeNull();
  });
});
