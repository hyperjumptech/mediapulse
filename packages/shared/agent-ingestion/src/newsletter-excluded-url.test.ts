import { describe, expect, it } from "vitest";

import {
  newsletterExclusionOf,
  withoutNewsletterExclusions,
} from "./newsletter-excluded-url";

const GOOGLE_NEWS_LINK =
  "https://news.google.com/rss/articles/CBMirAFBVV95cUxPM294bDFIdHl6YUsxTVlWT21BQWRHN21ZTk9uZGlKMWhDamtwTXJf?oc=5";

describe("newsletterExclusionOf", () => {
  it("excludes a Google News redirect link the pipeline cannot resolve", () => {
    // Assert
    expect(newsletterExclusionOf(GOOGLE_NEWS_LINK)).toBe("blocked_host");
  });

  it("excludes a reader-contributed host", () => {
    // Assert
    expect(
      newsletterExclusionOf(
        "https://www.readers.id/read/contoh-satu-perluas-jaringan-fiber-di-ntt",
      ),
    ).toBe("user_generated");
  });

  it("keeps an editorial article", () => {
    // Assert
    expect(
      newsletterExclusionOf(
        "https://money.example.com/read/2026/10/29/142831426/laba-zzaa-tembus-rp-966-triliun-apa-katalis-sahamnya",
      ),
    ).toBeUndefined();
  });
});

describe("withoutNewsletterExclusions", () => {
  it("drops excluded sources and keeps the rest in order", () => {
    // Arrange
    const sources = [
      { id: "a", url: "https://media.example.com/read/contoh-satu-laba-naik" },
      { id: "b", url: GOOGLE_NEWS_LINK },
      { id: "c", url: "https://www.readers.id/read/opini-tarif-ojol" },
      {
        id: "d",
        url: "https://www.example.go.id/id/berita-dan-kegiatan/siaran-pers/Pages/OKC-Terbitkan-Aturan-Penjaminan-Polis.aspx",
      },
    ];

    // Act
    const kept = withoutNewsletterExclusions(sources);

    // Assert
    expect(kept.map((source) => source.id)).toEqual(["a", "d"]);
  });
});
