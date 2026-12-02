import { describe, expect, it } from "vitest";

import { isUserGeneratedHost } from "./user-generated-host.js";

describe("isUserGeneratedHost", () => {
  it("flags a Kompasiana post", () => {
    expect(
      isUserGeneratedHost(
        "https://www.kompasiana.com/contoh/6a734ca234777c6be7790db2/contoh-satu-punya-mesin-growth-baru",
      ),
    ).toBe(true);
  });

  it("flags a Readers.id contributed post", () => {
    expect(
      isUserGeneratedHost(
        "https://www.readers.id/laba-bersih-zzab-naik-semester-i-2026",
      ),
    ).toBe(true);
  });

  it("does not flag a host ending in the same suffix", () => {
    expect(
      isUserGeneratedHost("https://thereaders.id/berita/contoh-satu"),
    ).toBe(false);
  });

  it("flags a Blogspot subdomain", () => {
    expect(
      isUserGeneratedHost("https://contohblog.blogspot.com/2026/08/x"),
    ).toBe(true);
  });

  it("flags a Blogspot country domain", () => {
    expect(isUserGeneratedHost("https://someone.blogspot.co.id/post")).toBe(
      true,
    );
  });

  it("flags a LinkedIn Pulse article", () => {
    expect(
      isUserGeneratedHost(
        "https://www.linkedin.com/pulse/contoh-satu-outlook-abc",
      ),
    ).toBe(true);
  });

  it("does not flag an editorial outlet", () => {
    expect(
      isUserGeneratedHost(
        "https://investasi.example.co.id/news/bisnis-data-center-topang-prospek-zzaa",
      ),
    ).toBe(false);
  });

  it("does not flag a LinkedIn company page", () => {
    expect(
      isUserGeneratedHost("https://www.linkedin.com/company/contoh-satu"),
    ).toBe(false);
  });

  it("does not flag a host that merely contains a platform name", () => {
    expect(
      isUserGeneratedHost(
        "https://mediumwave.example.co.id/berita/contoh-satu",
      ),
    ).toBe(false);
  });

  it("treats a missing url as editorial", () => {
    expect(isUserGeneratedHost(null)).toBe(false);
    expect(isUserGeneratedHost(undefined)).toBe(false);
  });
});
