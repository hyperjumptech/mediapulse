import { describe, expect, it } from "vitest";
import { deriveRegistrableDomain } from "./derive-registrable-domain.js";

describe("deriveRegistrableDomain", () => {
  it("returns the registrable domain for a plain .com host", () => {
    expect(
      deriveRegistrableDomain("https://www.example.com/2026/article"),
    ).toBe("example.com");
  });

  it("keeps the full multi-level country suffix", () => {
    expect(
      deriveRegistrableDomain("https://example.co.id/finansial/bursa"),
    ).toBe("example.co.id");
    expect(deriveRegistrableDomain("https://www.example.com.my/business")).toBe(
      "example.com.my",
    );
  });

  it("collapses a subdomain onto its registrable domain", () => {
    expect(
      deriveRegistrableDomain("https://finance.example.com/berita/abc"),
    ).toBe("example.com");
    expect(
      deriveRegistrableDomain("https://money.example.co.id/news/abc"),
    ).toBe("example.co.id");
  });

  it("resolves suffixes absent from the retired hand-rolled list", () => {
    expect(deriveRegistrableDomain("https://news.example.co.za/story")).toBe(
      "example.co.za",
    );
  });

  it("lowercases the host", () => {
    expect(deriveRegistrableDomain("https://WWW.Example.COM/berita")).toBe(
      "example.com",
    );
  });

  it("returns an empty string for an unparsable URL", () => {
    expect(deriveRegistrableDomain("not a url")).toBe("");
  });

  it("agrees with the domain OpenPageRank echoes back", () => {
    expect(deriveRegistrableDomain("https://www.example.net/market/x")).toBe(
      "example.net",
    );
  });
});
