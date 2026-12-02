import { describe, expect, it } from "vitest";
import { derivePublisherFromUrl } from "./derive-publisher-from-url.js";

describe("derivePublisherFromUrl", () => {
  it("returns the brand label for a plain .com host", () => {
    expect(derivePublisherFromUrl("https://www.example.com/2026/article")).toBe(
      "Example",
    );
  });

  it("handles multi-level country suffixes", () => {
    expect(derivePublisherFromUrl("https://www.example.com.my/business")).toBe(
      "Example",
    );
    expect(
      derivePublisherFromUrl("https://example.co.id/finansial/bursa"),
    ).toBe("Example");
  });

  it("handles non-commercial Indonesian suffixes", () => {
    expect(
      derivePublisherFromUrl("https://www.example.go.id/id/berita/abc"),
    ).toBe("Example");
    expect(derivePublisherFromUrl("https://example.ac.id/berita/abc")).toBe(
      "Example",
    );
    expect(derivePublisherFromUrl("https://www.example.or.id/artikel")).toBe(
      "Example",
    );
  });

  it("picks the brand from a deeper subdomain on a country suffix", () => {
    expect(derivePublisherFromUrl("https://money.example.co.id/news/abc")).toBe(
      "Example",
    );
  });

  it("ignores a language/region subdomain on a .com host", () => {
    expect(derivePublisherFromUrl("https://id.example.com/news/xyz")).toBe(
      "Example",
    );
  });

  it("resolves suffixes absent from the retired hand-rolled list", () => {
    expect(derivePublisherFromUrl("https://news.example.co.za/story")).toBe(
      "Example",
    );
  });

  it("returns an empty string for an unparsable URL", () => {
    expect(derivePublisherFromUrl("not a url")).toBe("");
  });
});
