import { describe, expect, it } from "vitest";

import type { InvokeAgentJobPayload } from "./execute-schedule";
import {
  openInvokeAgentBody,
  sealInvokeAgentPayload,
} from "./sealed-invoke-agent-payload";

const SECRET = "test-provider-key-value";

const payload: InvokeAgentJobPayload = {
  jobId: "job-1",
  executionId: "exec-1",
  scheduleExecutionId: "se-1",
  pipelineId: "p-1",
  pipelineStepId: "ps-1",
  domainIntegrationId: "di-1",
  agentId: "a-1",
  agentVersion: "1.0.0",
  endpointUrl: "https://agent.example/invoke",
  body: {
    input: { id: "x" },
    config: { model: { apiKey: SECRET, name: "test-model" } },
    contract: { brief: "Write briefly", version: "1" },
  },
  timeoutMs: 1000,
  priority: 0,
};

describe("sealInvokeAgentPayload", () => {
  it("keeps the routing fields and leaves no substituted secret in the queued payload", () => {
    // Act
    const sealed = sealInvokeAgentPayload(payload, "master-key");

    // Assert
    expect(sealed).toMatchObject({ jobId: "job-1", agentId: "a-1" });
    expect(sealed).not.toHaveProperty("body");
    expect(JSON.stringify(sealed)).not.toContain(SECRET);
  });
});

describe("openInvokeAgentBody", () => {
  it("returns the exact body that was sealed", () => {
    // Setup
    const sealed = sealInvokeAgentPayload(payload, "master-key");

    // Act
    const body = openInvokeAgentBody(sealed, "master-key");

    // Assert
    expect(body).toEqual(payload.body);
  });

  it("opens a body sealed before the master key was rotated", () => {
    // Setup
    const sealed = sealInvokeAgentPayload(payload, "old-key");

    // Act
    const body = openInvokeAgentBody(sealed, "new-key", "old-key");

    // Assert
    expect(body).toEqual(payload.body);
  });

  it("throws when no key opens the body", () => {
    // Setup
    const sealed = sealInvokeAgentPayload(payload, "master-key");

    // Act & Assert
    expect(() => openInvokeAgentBody(sealed, "other-key")).toThrow();
  });

  it("accepts a job queued before bodies were sealed", () => {
    // Act
    const body = openInvokeAgentBody(payload, "master-key");

    // Assert
    expect(body).toEqual(payload.body);
  });
});
