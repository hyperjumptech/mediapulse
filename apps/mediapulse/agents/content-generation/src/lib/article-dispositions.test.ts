/** @vitest-environment node */
import { describe, expect, it } from "vitest";

import {
  createArticleDispositionLedger,
  resolveArticleBodyState,
} from "./article-dispositions.js";

describe("createArticleDispositionLedger", () => {
  it("keeps the last recorded stage and the body state it was registered with", () => {
    const ledger = createArticleDispositionLedger();
    const source = { dataSourceId: "a", section: "quickHits" };
    ledger.register(source, "fetched");

    ledger.record(source, "selected");
    ledger.record(source, "summary", "llm_error");

    expect(ledger.entries()).toEqual([
      {
        dataSourceId: "a",
        section: "quickHits",
        stage: "summary",
        reason: "llm_error",
        body: "fetched",
      },
    ]);
  });

  it("records only the sources that a step removed", () => {
    const ledger = createArticleDispositionLedger();
    const kept = { dataSourceId: "kept" };
    const removed = { dataSourceId: "removed" };

    ledger.recordRemoved([kept, removed], [kept], "event_dedup");

    expect(ledger.entries()).toEqual([
      { dataSourceId: "removed", section: null, stage: "event_dedup" },
    ]);
  });

  it("ignores a source without an id", () => {
    const ledger = createArticleDispositionLedger();

    ledger.register({}, "stored");
    ledger.record({}, "rendered");

    expect(ledger.entries()).toEqual([]);
  });
});

describe("resolveArticleBodyState", () => {
  it.each([
    [{ hasStoredBody: true, wasRequested: false }, "stored"],
    [{ hasStoredBody: false, wasRequested: false }, "not_requested"],
    [{ hasStoredBody: false, wasRequested: true }, "requested_not_fetched"],
    [
      {
        hasStoredBody: false,
        wasRequested: true,
        fetchStatus: "succeeded" as const,
      },
      "fetched",
    ],
    [
      {
        hasStoredBody: false,
        wasRequested: true,
        fetchStatus: "gate_dropped" as const,
      },
      "gate_dropped",
    ],
  ])("maps %o to %s", (params, expected) => {
    expect(resolveArticleBodyState(params)).toBe(expected);
  });
});
