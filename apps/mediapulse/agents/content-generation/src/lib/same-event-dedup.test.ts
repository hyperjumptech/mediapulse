import { describe, expect, it } from "vitest";

import { buildSameEventPrompt, laterTellings } from "./same-event-dedup.js";

describe("buildSameEventPrompt", () => {
  it("numbers each item from one with its points beneath", () => {
    const prompt = buildSameEventPrompt([
      {
        title: "Telekom Contoh opens SME programme",
        points: ["It has 12,838 registrants."],
      },
      { title: "Bank Contoh signs bond deal", points: [] },
    ]);

    expect(prompt).toBe(
      "1. Telekom Contoh opens SME programme\n   - It has 12,838 registrants.\n\n2. Bank Contoh signs bond deal",
    );
  });
});

describe("laterTellings", () => {
  it("keeps the first item of a group and marks the rest as repeats", () => {
    const repeats = laterTellings(
      [{ event: "SME programme launch", items: [4, 1, 3] }],
      5,
    );

    expect([...repeats.entries()]).toEqual([
      [2, { keptIndex: 0, event: "SME programme launch" }],
      [3, { keptIndex: 0, event: "SME programme launch" }],
    ]);
  });

  it("ignores item numbers outside the issue and groups left with one item", () => {
    const repeats = laterTellings(
      [
        { event: "out of range", items: [0, 2, 9] },
        { event: "repeated number", items: [3, 3] },
      ],
      3,
    );

    expect(repeats.size).toBe(0);
  });

  it("joins overlapping groups under their earliest item", () => {
    const repeats = laterTellings(
      [
        { event: "first", items: [3, 4] },
        { event: "second", items: [2, 3] },
      ],
      4,
    );

    expect([...repeats.entries()]).toEqual([
      [2, { keptIndex: 1, event: "first" }],
      [3, { keptIndex: 1, event: "first" }],
    ]);
  });
});
