import { describe, expect, it } from "vitest";

import { fetchUrlFor, wholeArticleUrlFor } from "./fetch-url-rewrites";

describe("fetchUrlFor", () => {
  it("fetches an article on an AMP-rewrite host through its AMP page", () => {
    // Assert
    expect(
      fetchUrlFor(
        "https://timesindonesia.co.id/ekonomi/512345/regulator-dorong-sektor-jasa-keuangan?utm_source=x",
      ),
    ).toBe(
      "https://timesindonesia.co.id/ekonomi/512345/regulator-dorong-sektor-jasa-keuangan/amp",
    );
  });

  it("covers the www host and leaves an AMP URL alone", () => {
    // Assert
    expect(fetchUrlFor("https://www.timesindonesia.co.id/read/1/")).toBe(
      "https://www.timesindonesia.co.id/read/1/amp",
    );
    expect(fetchUrlFor("https://timesindonesia.co.id/read/1/amp")).toBe(
      "https://timesindonesia.co.id/read/1/amp",
    );
  });

  it("leaves other hosts and unparseable URLs unchanged", () => {
    // Assert
    expect(fetchUrlFor("https://www.example.co.id/read/contoh-laba?x=1")).toBe(
      "https://www.example.co.id/read/contoh-laba?x=1",
    );
    expect(fetchUrlFor("not a url")).toBe("not a url");
  });
});

describe("wholeArticleUrlFor", () => {
  it("maps every page of a paginated article to its whole-article form", () => {
    // Arrange
    const articleUrl =
      "https://teknologi.bisnis.com/read/20260825/101/1/contoh-laba-semester";

    // Assert
    for (const suffix of ["", "/", "/2", "/all", "/All", "?utm_source=x"]) {
      expect(wholeArticleUrlFor(`${articleUrl}${suffix}`)).toBe(
        `${articleUrl}/All`,
      );
    }
  });

  it("returns null for other hosts, listing pages and unparseable URLs", () => {
    // Assert
    expect(
      wholeArticleUrlFor("https://www.bisnis.com/index?page=2"),
    ).toBeNull();
    expect(
      wholeArticleUrlFor("https://notbisnis.com/read/1/contoh"),
    ).toBeNull();
    expect(wholeArticleUrlFor("not a url")).toBeNull();
  });
});
