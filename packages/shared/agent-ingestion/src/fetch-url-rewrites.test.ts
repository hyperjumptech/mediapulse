import { describe, expect, it } from "vitest";

import { fetchUrlFor } from "./fetch-url-rewrites";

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
