import { describe, expect, it } from "vitest";
import {
  publisherNameFromSiteMetadata,
  publisherNameMatchesDomain,
  sanitizePublisherDisplayName,
} from "./publisher-display-name.js";

describe("publisherNameFromSiteMetadata", () => {
  it("rejects a section name a subdomain declares as its site name", () => {
    const name = publisherNameFromSiteMetadata(
      "Metropolis",
      "https://metropolis.example.co.id/andi-contoh-hadiri-tech-week",
    );

    expect(name).toBe("");
  });

  it("rejects a company's legal name", () => {
    const name = publisherNameFromSiteMetadata(
      "PT. Example Media Nusantara",
      "https://stocksetup.example.co.id/news/zzaa-segera-tebar-dividen",
    );

    expect(name).toBe("");
  });

  it("keeps the brand from a headline or tagline joined to it", () => {
    const fromHeadline = publisherNameFromSiteMetadata(
      "10 UMKM Pangan Tembus Jaringan Ritel MerekSatu Indonesia - Berita Contoh",
      "https://beritacontoh.com/a",
    );
    const fromTagline = publisherNameFromSiteMetadata(
      "kabarcontoh.com | Portal Berita Jawa Timur Hari Ini",
      "https://kabarcontoh.com/a",
    );
    const fromBareHyphen = publisherNameFromSiteMetadata(
      "INFOCONTOH-Bersama membangun Indonesia",
      "https://infocontoh.com/a",
    );

    expect(fromHeadline).toBe("Berita Contoh");
    expect(fromTagline).toBe("kabarcontoh.com");
    expect(fromBareHyphen).toBe("INFOCONTOH");
  });

  it("rejects a tagline whose parts never name the site", () => {
    const name = publisherNameFromSiteMetadata(
      "Sampel Indonesia: Menebar Fakta, Menuai Kebenaran",
      "https://sampelid.com/a",
    );

    expect(name).toBe("");
  });

  it("rejects another site's domain", () => {
    const name = publisherNameFromSiteMetadata(
      "CONTOH.tv",
      "https://example.com/a",
    );

    expect(name).toBe("");
  });

  it("rejects a headline that does not name the site", () => {
    const name = publisherNameFromSiteMetadata(
      "BSC Dorong Hilirisasi dan Digitalisasi untuk Perkuat Ekonomi Lampung",
      "https://example.co/a",
    );

    expect(name).toBe("");
  });

  it("reads a URL given as the site name as its hostname", () => {
    const name = publisherNameFromSiteMetadata(
      "https://www.example.com/",
      "https://example.com/a",
    );

    expect(name).toBe("example.com");
  });

  it("keeps a real name even when it shares nothing with the domain", () => {
    const unrelatedBrand = publisherNameFromSiteMetadata(
      "Kuarsa",
      "https://example.com/a",
    );
    const university = publisherNameFromSiteMetadata(
      "Universitas Contoh",
      "https://example.ac.id/a",
    );

    expect(unrelatedBrand).toBe("Kuarsa");
    expect(university).toBe("Universitas Contoh");
  });

  it("keeps a name that spells out the domain's brand", () => {
    const name = publisherNameFromSiteMetadata(
      "The Example Post",
      "https://www.theexamplepost.com/business/a",
    );

    expect(name).toBe("The Example Post");
  });

  it("still rejects generic placeholders", () => {
    expect(publisherNameFromSiteMetadata("Home", "https://a.com/x")).toBe("");
    expect(publisherNameFromSiteMetadata("Umum", "https://example.com/x")).toBe(
      "",
    );
  });
});

describe("sanitizePublisherDisplayName", () => {
  it("keeps a real publisher name and collapses its whitespace", () => {
    expect(sanitizePublisherDisplayName("  The Example  Post ")).toBe(
      "The Example Post",
    );
  });

  it("rejects a generic placeholder site name", () => {
    expect(sanitizePublisherDisplayName("Home")).toBe("");
    expect(sanitizePublisherDisplayName("beranda")).toBe("");
    expect(sanitizePublisherDisplayName("Google News")).toBe("");
  });

  it("rejects an empty, absent, or letterless value", () => {
    expect(sanitizePublisherDisplayName("   ")).toBe("");
    expect(sanitizePublisherDisplayName(undefined)).toBe("");
    expect(sanitizePublisherDisplayName(null)).toBe("");
    expect(sanitizePublisherDisplayName("2026")).toBe("");
  });

  it("rejects a value long enough to be a headline rather than a name", () => {
    const headline = "A".repeat(81);

    expect(sanitizePublisherDisplayName(headline)).toBe("");
  });
});

describe("publisherNameMatchesDomain", () => {
  it("accepts a name that only adds spacing and casing", () => {
    expect(
      publisherNameMatchesDomain("The Example Post", "theexamplepost.com"),
    ).toBe(true);
    expect(publisherNameMatchesDomain("Sampel Tekno", "sampeltekno.com")).toBe(
      true,
    );
    expect(
      publisherNameMatchesDomain("ZZTV Indonesia", "zztvindonesia.com"),
    ).toBe(true);
  });

  it("accepts a name for a multi-level country suffix", () => {
    expect(publisherNameMatchesDomain("Example", "example.co.id")).toBe(true);
  });

  it("rejects a name that adds or drops a word", () => {
    expect(
      publisherNameMatchesDomain("Sampel Teknologi", "sampeltekno.com"),
    ).toBe(false);
    expect(publisherNameMatchesDomain("Example", "examplenews.com")).toBe(
      false,
    );
  });

  it("rejects a name for a domain with no brand token", () => {
    expect(publisherNameMatchesDomain("Anything", "not a domain")).toBe(false);
  });
});
