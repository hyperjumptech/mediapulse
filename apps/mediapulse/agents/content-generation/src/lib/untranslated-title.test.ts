import { describe, expect, it } from "vitest";

import { looksUntranslated } from "./untranslated-title.js";

describe("looksUntranslated", () => {
  it("flags a title left in Indonesian", () => {
    expect(
      looksUntranslated(
        "Nahkoda Baru Contoh Perkuat Ekosistem Digital untuk Kawal Transformasi",
      ),
    ).toBe(true);
    expect(
      looksUntranslated(
        "Polda Contoh bekuk 12 orang dari 21 kasus migas dan tambang ilegal",
      ),
    ).toBe(true);
    expect(
      looksUntranslated("Contohsel Genjot UKM Pakai AI Biar Lebih Cuan"),
    ).toBe(true);
  });

  it("passes an English title that keeps Indonesian proper nouns", () => {
    expect(
      looksUntranslated(
        "Bank Pembangunan Contoh raises Rp2 trillion from a bond sale",
      ),
    ).toBe(false);
    expect(
      looksUntranslated("Telekom Contoh signs tower deal in Jakarta"),
    ).toBe(false);
  });

  it("needs two distinct Indonesian words, not one repeated", () => {
    expect(looksUntranslated("Dan Contoh named chief of Dan Group")).toBe(
      false,
    );
  });
});
