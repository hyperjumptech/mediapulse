import { describe, expect, it } from "vitest";

import { pickPublisherName } from "./pick-publisher-name.js";

describe("pickPublisherName", () => {
  it("keeps a manual name over the site name the fetch read", () => {
    const name = pickPublisherName({
      storedName: "BERITA CONTOH",
      storedNameSource: "manual",
      fetchedSiteName: "PT. Berita Contoh Mediatama",
    });

    expect(name).toBe("BERITA CONTOH");
  });

  it("uses the fetched site name over a name derived from the URL", () => {
    const name = pickPublisherName({
      storedName: "Examplepost",
      storedNameSource: "derived",
      fetchedSiteName: "The Example Post",
    });

    expect(name).toBe("The Example Post");
  });

  it("uses the fetched site name over a model or earlier site name, as the reference table will", () => {
    const overModel = pickPublisherName({
      storedName: "Example",
      storedNameSource: "llm",
      fetchedSiteName: "Example.com",
    });
    const overSiteName = pickPublisherName({
      storedName: "Example.com",
      storedNameSource: "site_metadata",
      fetchedSiteName: "Example Indonesia",
    });

    expect(overModel).toBe("Example.com");
    expect(overSiteName).toBe("Example Indonesia");
  });

  it("uses the fetched site name when the domain has no reference row", () => {
    const name = pickPublisherName({
      storedName: "Poscontoh",
      storedNameSource: null,
      fetchedSiteName: "Pos Contoh",
    });

    expect(name).toBe("Pos Contoh");
  });

  it("falls back to whichever name exists", () => {
    const storedOnly = pickPublisherName({
      storedName: "Pos Contoh",
      storedNameSource: "manual",
      fetchedSiteName: undefined,
    });
    const fetchedOnly = pickPublisherName({
      storedName: undefined,
      storedNameSource: undefined,
      fetchedSiteName: "Pos Contoh",
    });

    expect(storedOnly).toBe("Pos Contoh");
    expect(fetchedOnly).toBe("Pos Contoh");
  });
});
