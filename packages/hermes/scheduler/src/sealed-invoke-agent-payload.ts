import {
  decryptSecretVariableValueWithFallback,
  encryptSecretVariableValue,
} from "@hermes/domain-integration-crypto";

import type { InvokeAgentJobPayload } from "./execute-schedule";

export type SealedInvokeAgentJobPayload = Omit<
  InvokeAgentJobPayload,
  "body"
> & {
  sealedBody: string;
};

export type QueuedInvokeAgentJobPayload =
  | InvokeAgentJobPayload
  | SealedInvokeAgentJobPayload;

export const sealInvokeAgentPayload = (
  payload: InvokeAgentJobPayload,
  masterKey: string,
): SealedInvokeAgentJobPayload => {
  const { body, ...rest } = payload;

  return {
    ...rest,
    sealedBody: encryptSecretVariableValue(JSON.stringify(body), masterKey),
  };
};

export const openInvokeAgentBody = (
  payload: QueuedInvokeAgentJobPayload,
  masterKey: string,
  fallbackMasterKey?: string,
): InvokeAgentJobPayload["body"] => {
  if (!("sealedBody" in payload)) {
    return payload.body;
  }

  return JSON.parse(
    decryptSecretVariableValueWithFallback(
      payload.sealedBody,
      masterKey,
      fallbackMasterKey,
    ),
  ) as InvokeAgentJobPayload["body"];
};
