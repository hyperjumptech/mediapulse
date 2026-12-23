import { describe, expect, it } from "vitest";

import {
  buildDropReasonSections,
  dropReasonLabel,
  dropReasonSectionId,
} from "./drop-reason-sections.js";

describe("buildDropReasonSections", () => {
  it("separates quality rejections from drops that are by design", () => {
    // Act
    const sections = buildDropReasonSections({
      existing: 60,
      relevance: 30,
      freshness: 10,
      deadUrl: 0,
    });

    // Assert
    expect(sections.map(({ id, title }) => ({ id, title }))).toEqual([
      {
        id: "why-drops-rejected",
        title: "Rejected for quality: 40 of 100 dropped links",
      },
      {
        id: "why-drops-by-design",
        title: "Skipped by design: 60 of 100 dropped links",
      },
    ]);
    expect(sections[0]?.widget).toMatchObject({
      kind: "table",
      rows: [
        ["Not about a ticker", 30, "30%", expect.any(String)],
        ["Too old or dated in the future", 10, "10%", expect.any(String)],
      ],
    });
  });

  it("leaves out a group with no drops, and everything when nothing dropped", () => {
    // Act
    const onlyByDesign = buildDropReasonSections({ existing: 3 });
    const none = buildDropReasonSections({ existing: 0 });

    // Assert
    expect(onlyByDesign.map((section) => section.id)).toEqual([
      "why-drops-by-design",
    ]);
    expect(none).toEqual([]);
  });

  it("shows a reason it does not know under its raw name", () => {
    // Act
    const label = dropReasonLabel("contentQuality");
    const sectionId = dropReasonSectionId("contentQuality");

    // Assert
    expect(label).toBe("contentQuality");
    expect(sectionId).toBe("why-drops-rejected");
  });
});
