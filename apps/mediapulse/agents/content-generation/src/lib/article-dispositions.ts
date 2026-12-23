import type { FetchEventStatus } from "@workspace/agent-data-api-contract";

import type { SourceForGeneration } from "../types.js";

export type ArticleDispositionStage =
  | "candidate"
  | "body"
  | "context_budget"
  | "cross_run_dedup"
  | "event_dedup"
  | "section_freshness"
  | "selection"
  | "selected"
  | "summary"
  | "same_event"
  | "translated_event"
  | "repeated_claims"
  | "rendered";

export type ArticleBodyState =
  | "stored"
  | "fetched"
  | "fetch_failed"
  | "gate_dropped"
  | "requested_not_fetched"
  | "not_requested";

export type ArticleDisposition = {
  dataSourceId: string;
  section: string | null;
  stage: ArticleDispositionStage;
  reason?: string;
  body?: ArticleBodyState;
};

type DispositionSource = Pick<SourceForGeneration, "dataSourceId" | "section">;

export type ArticleDispositionLedger = {
  register: (source: DispositionSource, body: ArticleBodyState) => void;
  record: (
    source: DispositionSource,
    stage: ArticleDispositionStage,
    reason?: string,
  ) => void;
  recordRemoved: (
    before: readonly DispositionSource[],
    after: readonly DispositionSource[],
    stage: ArticleDispositionStage,
    reason?: string,
  ) => void;
  entries: () => ArticleDisposition[];
};

export const createArticleDispositionLedger = (): ArticleDispositionLedger => {
  const dispositions = new Map<string, ArticleDisposition>();

  const record: ArticleDispositionLedger["record"] = (
    source,
    stage,
    reason,
  ) => {
    if (source.dataSourceId === undefined) {
      return;
    }
    const body = dispositions.get(source.dataSourceId)?.body;
    dispositions.set(source.dataSourceId, {
      dataSourceId: source.dataSourceId,
      section: source.section ?? null,
      stage,
      ...(reason !== undefined ? { reason } : {}),
      ...(body !== undefined ? { body } : {}),
    });
  };

  return {
    register: (source, body) => {
      if (source.dataSourceId === undefined) {
        return;
      }
      dispositions.set(source.dataSourceId, {
        dataSourceId: source.dataSourceId,
        section: source.section ?? null,
        stage: "candidate",
        body,
      });
    },
    record,
    recordRemoved: (before, after, stage, reason) => {
      const keptIds = new Set(after.map((source) => source.dataSourceId));
      for (const source of before) {
        if (!keptIds.has(source.dataSourceId)) {
          record(source, stage, reason);
        }
      }
    },
    entries: () => [...dispositions.values()],
  };
};

export const resolveArticleBodyState = (params: {
  hasStoredBody: boolean;
  wasRequested: boolean;
  fetchStatus?: FetchEventStatus;
}): ArticleBodyState => {
  if (params.fetchStatus === "succeeded") {
    return "fetched";
  }
  if (params.fetchStatus !== undefined) {
    return params.fetchStatus;
  }
  if (params.hasStoredBody) {
    return "stored";
  }

  return params.wasRequested ? "requested_not_fetched" : "not_requested";
};
