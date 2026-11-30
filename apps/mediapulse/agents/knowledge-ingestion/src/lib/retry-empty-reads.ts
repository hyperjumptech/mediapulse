import type { OrganonIngestionClient } from "@mediapulse/knowledge-graph";
import type { AgentDataApiClient } from "@workspace/agent-data-api-client";
import { ORGANON_INGESTION_RETRIES_MAX } from "@workspace/agent-data-api-contract";

import type { EmptyRead } from "./check-evidence.js";
import { chunked } from "./chunked.js";

export type EmptyReadRetryResult = {
  claimed: number;
  resent: number;
  failed: number;
};

const sendAgain = async ({
  organon,
  dataApi,
  emptyRead,
  now,
}: {
  organon: Pick<OrganonIngestionClient, "readJobRequest" | "startIngestion">;
  dataApi: Pick<AgentDataApiClient, "organonIngestionSends">;
  emptyRead: EmptyRead;
  now: () => Date;
}): Promise<boolean> => {
  const request = await organon.readJobRequest(emptyRead.organonJobId);
  if (request === null) {
    return false;
  }
  const { jobId } = await organon.startIngestion(request);
  await dataApi.organonIngestionSends.create([
    {
      canonicalUrl: emptyRead.canonicalUrl,
      tickerSymbols: emptyRead.tickerSymbols,
      organonJobId: jobId,
      sentAt: now().toISOString(),
    },
  ]);

  return true;
};

export const retryEmptyReads = async ({
  organon,
  dataApi,
  emptyReads,
  now,
}: {
  organon: Pick<OrganonIngestionClient, "readJobRequest" | "startIngestion">;
  dataApi: Pick<
    AgentDataApiClient,
    "organonIngestionEmptyReadRetries" | "organonIngestionSends"
  >;
  emptyReads: readonly EmptyRead[];
  now: () => Date;
}): Promise<EmptyReadRetryResult> => {
  const emptyReadByJobId = new Map(
    emptyReads.map((emptyRead) => [emptyRead.organonJobId, emptyRead]),
  );

  const claimedJobIds: string[] = [];
  for (const organonJobIds of chunked(
    [...emptyReadByJobId.keys()],
    ORGANON_INGESTION_RETRIES_MAX,
  )) {
    const claim = await dataApi.organonIngestionEmptyReadRetries.create({
      organonJobIds,
    });
    claimedJobIds.push(...claim.claimedJobIds);
  }

  let resent = 0;
  let failed = 0;
  for (const jobId of claimedJobIds) {
    const emptyRead = emptyReadByJobId.get(jobId);
    const wasSent =
      emptyRead !== undefined &&
      (await sendAgain({ organon, dataApi, emptyRead, now }).catch(
        () => false,
      ));
    if (wasSent) {
      resent += 1;
    } else {
      failed += 1;
    }
  }

  return { claimed: claimedJobIds.length, resent, failed };
};
