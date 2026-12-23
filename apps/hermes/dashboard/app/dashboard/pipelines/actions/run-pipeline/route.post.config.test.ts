/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";

import { HERMES_ENQUEUE_CORRELATION_METADATA_KEY } from "@hermes/scheduler/enqueue-diagnostics-correlation";
import {
  DEFAULT_INVOKE_AGENT_JOB_TIMEOUT_MS,
  type InvokeAgentJobPayload,
} from "@hermes/scheduler";

let mockXRequestId: string | null | undefined;

const { addJobsMock, editJobMock } = vi.hoisted(() => ({
  addJobsMock: vi.fn(),
  editJobMock: vi.fn(),
}));

vi.mock("@/lib/hermes-job-queue", () => ({
  getHermesJobQueue: () => ({
    addJobs: addJobsMock,
    editJob: editJobMock,
  }),
}));

vi.mock("next/headers", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/headers")>();
  return {
    ...actual,
    headers: vi.fn(async () => ({
      get: (name: string) => {
        if (name.toLowerCase() !== "x-request-id") return null;
        return mockXRequestId ?? null;
      },
    })),
  };
});

import {
  agentHttpBodyToRawString,
  createRunPipelineHandler,
  defaultEnqueueManualAgentInvocations,
  detailFromAgentErrorBody,
} from "./route.post.config";

const mockDashboardUser = {
  id: "u1",
  name: "A",
  email: "a@b.com",
} as const;

const request = (body: {
  pipelineId: string;
  params?: Record<string, string | number | boolean>;
}) =>
  ({
    body,
    params: {},
    headers: new Headers(),
    searchParams: {},
    user: mockDashboardUser,
  }) as never;

const createExecutionPersistenceStubs = () => {
  const stubs = {
    manualPipelineExecution: {
      create: vi.fn().mockResolvedValue({ id: "manual-exec-1" }),
      findUnique: vi.fn().mockResolvedValue({ cancelledAt: null }),
      update: vi.fn().mockResolvedValue(undefined),
    },
    manualPipelineStepExecution: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn().mockResolvedValue(undefined),
    },
    agentJobExecution: {
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
      update: vi.fn().mockResolvedValue(undefined),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      count: vi.fn().mockResolvedValue(0),
    },
  };
  return stubs;
};

const createPipelineWithSteps = () => ({
  id: "p-1",
  name: "P",
  domainIntegrationId: "di-1",
  executionConfig: null,
  steps: [
    {
      id: "s1",
      order: 1,
      agentId: "ag1",
      agentVersion: "1.0.0",
      agentConfigId: null,
      agentContractId: null,
      input: { id: "single-id" },
      config: {},
      agentConfig: null,
    },
  ],
});

describe("agentHttpBodyToRawString", () => {
  it("stringifies objects and detects empty strings", () => {
    expect(agentHttpBodyToRawString({ a: 1 })).toEqual({
      raw: '{"a":1}',
      isEmpty: false,
    });
    expect(agentHttpBodyToRawString("")).toEqual({ raw: "", isEmpty: true });
    expect(agentHttpBodyToRawString(null)).toEqual({ raw: "", isEmpty: true });
  });
});

describe("detailFromAgentErrorBody", () => {
  it("handles nullish and plain string values", () => {
    expect(detailFromAgentErrorBody(null)).toBe(
      "Unknown error (empty response body)",
    );
    expect(detailFromAgentErrorBody(undefined)).toBe(
      "Unknown error (empty response body)",
    );
    expect(detailFromAgentErrorBody("  plain  ")).toBe("plain");
  });

  it("prefers message field from objects/JSON strings", () => {
    expect(detailFromAgentErrorBody('{"message":"No data"}')).toBe("No data");
    expect(detailFromAgentErrorBody({ message: "No data" })).toBe("No data");
  });

  it("adds a gateway hint for 502/503/504 when the body is empty", () => {
    expect(detailFromAgentErrorBody(null, { statusCode: 502 })).toContain(
      "Bad gateway or upstream error",
    );
    expect(detailFromAgentErrorBody(undefined, { statusCode: 503 })).toContain(
      "reverse proxy",
    );
    expect(detailFromAgentErrorBody("", { statusCode: 504 })).toContain(
      "load balancer",
    );
  });

  it("does not replace a concrete message for 502", () => {
    expect(
      detailFromAgentErrorBody(
        { message: "Rate limited" },
        { statusCode: 502 },
      ),
    ).toBe("Rate limited");
  });
});

describe("createRunPipelineHandler", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockXRequestId = undefined;
  });

  it("returns error when pipeline is missing", async () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = createRunPipelineHandler({
      db: {
        ...createExecutionPersistenceStubs(),
        pipeline: { findUnique: vi.fn().mockResolvedValue(null) },
      } as never,
    });
    const result = await handler(request({ pipelineId: "missing" }));
    expect(result.status).toBe(false);
    expect((result as { message?: string }).message).toBe("Pipeline not found");
    expect(logSpy).toHaveBeenCalledWith(
      "[hermes-dashboard:run-pipeline]",
      "Pipeline not found",
      expect.objectContaining({
        phase: "load-pipeline",
        pipelineId: "missing",
      }),
    );
    logSpy.mockRestore();
  });

  it("returns error and logs when an unexpected error is thrown", async () => {
    const logSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = createRunPipelineHandler({
      db: {
        ...createExecutionPersistenceStubs(),
        pipeline: {
          findUnique: vi.fn().mockRejectedValue(new Error("db down")),
        },
      } as never,
    });
    const result = await handler(request({ pipelineId: "p-1" }));
    expect(result.status).toBe(false);
    expect((result as { message?: string }).message).toBe(
      "Run pipeline failed: db down",
    );
    expect(logSpy).toHaveBeenCalledWith(
      "[hermes-dashboard:run-pipeline]",
      "Unexpected error while running pipeline",
      expect.objectContaining({
        phase: "unhandled",
        pipelineId: "p-1",
      }),
      expect.any(Error),
    );
    logSpy.mockRestore();
  });

  it("returns failed run with 0 invocations when planning yields no jobs", async () => {
    const stubs = createExecutionPersistenceStubs();
    const handler = createRunPipelineHandler({
      expandStepInputs: async () => [],
      db: {
        ...stubs,
        pipeline: {
          findUnique: vi.fn().mockResolvedValue(createPipelineWithSteps()),
        },
        variable: { findMany: vi.fn().mockResolvedValue([]) },
        agentRegistry: {
          findFirst: vi.fn().mockResolvedValue({
            agentId: "ag1",
            agentVersion: "1.0.0",
            endpoint: { url: "https://agent.example/run", method: "POST" },
            inputSchema: null,
            configSchema: null,
            isActive: true,
          }),
          findMany: vi.fn().mockResolvedValue([
            {
              agentId: "ag1",
              agentVersion: "1.0.0",
              domainIntegrationId: "di-1",
              endpoint: { url: "https://agent.example/run", method: "POST" },
              inputSchema: null,
              configSchema: null,
              isActive: true,
            },
          ]),
        },
        agentConfig: { findFirst: vi.fn().mockResolvedValue(null) },
      } as never,
    });

    const result = await handler(request({ pipelineId: "p-1" }));
    expect(result.status).toBe(true);
    expect(result).toMatchObject({
      data: {
        ok: true,
        invocationsRun: 0,
        runStatus: "failed",
      },
    });
    const createCall = stubs.manualPipelineExecution.create.mock
      .calls[0]?.[0] as {
      data: {
        errors?: Array<{ phase?: string; message?: string }>;
        metadata?: Record<string, unknown>;
      };
    };
    expect(createCall?.data.errors).toBeDefined();
    expect(createCall.data.errors?.[0]?.phase).toBe("planning");
    expect(createCall.data.errors?.[0]?.message).toMatch(
      /No invocations planned/i,
    );
    expect(createCall.data.metadata).toEqual(
      expect.objectContaining({
        source: "dashboard",
        initiatedByUserId: "u1",
        initiatedByUserEmail: "a@b.com",
        [HERMES_ENQUEUE_CORRELATION_METADATA_KEY]: expect.objectContaining({
          requestId: expect.stringMatching(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
          ),
        }),
      }),
    );
  });

  it("stores X-Request-Id on manual execution metadata when header is set", async () => {
    mockXRequestId = "dashboard-run-req-7";
    const stubs = createExecutionPersistenceStubs();
    const handler = createRunPipelineHandler({
      expandStepInputs: async () => [],
      db: {
        ...stubs,
        pipeline: {
          findUnique: vi.fn().mockResolvedValue(createPipelineWithSteps()),
        },
        variable: { findMany: vi.fn().mockResolvedValue([]) },
        agentRegistry: {
          findFirst: vi.fn().mockResolvedValue({
            agentId: "ag1",
            agentVersion: "1.0.0",
            endpoint: { url: "https://agent.example/run", method: "POST" },
            inputSchema: null,
            configSchema: null,
            isActive: true,
          }),
          findMany: vi.fn().mockResolvedValue([
            {
              agentId: "ag1",
              agentVersion: "1.0.0",
              domainIntegrationId: "di-1",
              endpoint: { url: "https://agent.example/run", method: "POST" },
              inputSchema: null,
              configSchema: null,
              isActive: true,
            },
          ]),
        },
        agentConfig: { findFirst: vi.fn().mockResolvedValue(null) },
      } as never,
    });

    await handler(request({ pipelineId: "p-1" }));
    const createCall = stubs.manualPipelineExecution.create.mock
      .calls[0]?.[0] as { data: { metadata?: Record<string, unknown> } };
    expect(
      createCall.data.metadata?.[HERMES_ENQUEUE_CORRELATION_METADATA_KEY],
    ).toEqual({ requestId: "dashboard-run-req-7" });
  });

  it("substitutes run params into step input and stores them on the execution", async () => {
    const enqueueMock = vi.fn().mockResolvedValue(undefined);
    const stubs = createExecutionPersistenceStubs();
    const pipeline = createPipelineWithSteps();
    pipeline.steps[0]!.input = { id: "{{params.itemId}}" };
    const registryAgent = {
      agentId: "ag1",
      agentVersion: "1.0.0",
      domainIntegrationId: "di-1",
      endpoint: { url: "https://agent.example/run", method: "POST" },
      inputSchema: null,
      configSchema: null,
      isActive: true,
    };
    const handler = createRunPipelineHandler({
      expandStepInputs: async (ctx) => [ctx.input],
      enqueueManualAgentInvocations: enqueueMock,
      db: {
        ...stubs,
        pipeline: { findUnique: vi.fn().mockResolvedValue(pipeline) },
        variable: { findMany: vi.fn().mockResolvedValue([]) },
        agentRegistry: {
          findFirst: vi.fn().mockResolvedValue(registryAgent),
          findMany: vi.fn().mockResolvedValue([registryAgent]),
        },
        agentConfig: { findFirst: vi.fn().mockResolvedValue(null) },
      } as never,
    });

    const result = await handler(
      request({ pipelineId: "p-1", params: { itemId: "item-9" } }),
    );

    expect(result.status).toBe(true);
    const createCall = stubs.manualPipelineExecution.create.mock
      .calls[0]?.[0] as { data: { runParams?: unknown } };
    expect(createCall.data.runParams).toEqual({ itemId: "item-9" });
    const batch = enqueueMock.mock.calls[0]?.[0] as Array<{
      payload: { body: { input: Record<string, unknown> } };
    }>;
    expect(batch[0]?.payload.body.input).toEqual({ id: "item-9" });
  });

  it("runs a pipeline whose step includes another pipeline", async () => {
    const enqueueMock = vi.fn().mockResolvedValue(undefined);
    const stubs = createExecutionPersistenceStubs();
    const rootPipeline = {
      ...createPipelineWithSteps(),
      timeout: null,
      steps: [
        {
          id: "include-child",
          order: 0,
          kind: "pipeline",
          agentId: null,
          agentVersion: null,
          targetPipelineId: "p-child",
          agentConfigId: null,
          agentContractId: null,
          input: { id: "{{params.itemId}}" },
          config: {},
          agentConfig: null,
        },
      ],
    };
    const childPipeline = {
      ...createPipelineWithSteps(),
      id: "p-child",
      name: "Child",
      timeout: 900_000,
    };
    const findUnique = vi.fn(async ({ where }: { where: { id: string } }) =>
      where.id === "p-child" ? childPipeline : rootPipeline,
    );
    const registryAgent = {
      agentId: "ag1",
      agentVersion: "1.0.0",
      domainIntegrationId: "di-1",
      endpoint: { url: "https://agent.example/run", method: "POST" },
      inputSchema: null,
      configSchema: null,
      isActive: true,
    };
    const handler = createRunPipelineHandler({
      expandStepInputs: async (ctx) => [ctx.input],
      enqueueManualAgentInvocations: enqueueMock,
      db: {
        ...stubs,
        pipeline: { findUnique },
        variable: { findMany: vi.fn().mockResolvedValue([]) },
        agentRegistry: {
          findFirst: vi.fn().mockResolvedValue(registryAgent),
          findMany: vi.fn().mockResolvedValue([registryAgent]),
        },
        agentConfig: { findFirst: vi.fn().mockResolvedValue(null) },
      } as never,
    });

    const result = await handler(
      request({ pipelineId: "p-1", params: { itemId: "item-3" } }),
    );

    expect(result.status).toBe(true);
    expect(result).toMatchObject({ data: { ok: true, invocationsRun: 1 } });
    const batch = enqueueMock.mock.calls[0]?.[0] as Array<{
      payload: {
        pipelineId: string;
        pipelineStepId: string;
        timeoutMs: number;
        body: { input: Record<string, unknown> };
      };
    }>;
    expect(batch[0]?.payload).toMatchObject({
      pipelineId: "p-1",
      pipelineStepId: "s1",
      timeoutMs: 900_000,
      body: { input: { id: "item-3" } },
    });
    expect(stubs.manualPipelineStepExecution.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          pipelineStepId: "s1",
          position: 0,
          expectedInvocationCount: 1,
        }),
      ],
    });
  });

  it("enqueues one invoke_agent job and returns running status", async () => {
    const enqueueMock = vi.fn().mockResolvedValue(undefined);
    const handler = createRunPipelineHandler({
      expandStepInputs: async (ctx) => [ctx.input],
      enqueueManualAgentInvocations: enqueueMock,
      db: {
        ...createExecutionPersistenceStubs(),
        pipeline: {
          findUnique: vi.fn().mockResolvedValue(createPipelineWithSteps()),
        },
        variable: { findMany: vi.fn().mockResolvedValue([]) },
        agentRegistry: {
          findFirst: vi.fn().mockResolvedValue({
            agentId: "ag1",
            agentVersion: "1.0.0",
            endpoint: { url: "https://agent.example/run", method: "POST" },
            inputSchema: null,
            configSchema: null,
            isActive: true,
          }),
          findMany: vi.fn().mockResolvedValue([
            {
              agentId: "ag1",
              agentVersion: "1.0.0",
              domainIntegrationId: "di-1",
              endpoint: { url: "https://agent.example/run", method: "POST" },
              inputSchema: null,
              configSchema: null,
              isActive: true,
            },
          ]),
        },
        agentConfig: { findFirst: vi.fn().mockResolvedValue(null) },
      } as never,
    });

    const result = await handler(request({ pipelineId: "p-1" }));
    expect(result.status).toBe(true);
    expect(result).toMatchObject({
      data: {
        ok: true,
        invocationsRun: 1,
        runStatus: "running",
        failedInvocationCount: 0,
      },
    });
    expect(enqueueMock).toHaveBeenCalledTimes(1);
    const batch = enqueueMock.mock.calls[0]?.[0] as Array<{
      payload: { endpointUrl: string; manualExecutionId: string };
    }>;
    expect(batch).toHaveLength(1);
    expect(batch[0]?.payload.endpointUrl).toBe("https://agent.example/run");
    expect(batch[0]?.payload.manualExecutionId).toBe("manual-exec-1");
  });

  it("returns failed when DataQueue enqueue throws", async () => {
    const enqueueMock = vi
      .fn()
      .mockRejectedValue(new Error("queue connection refused"));
    const stubs = createExecutionPersistenceStubs();
    const handler = createRunPipelineHandler({
      expandStepInputs: async (ctx) => [ctx.input],
      enqueueManualAgentInvocations: enqueueMock,
      db: {
        ...stubs,
        pipeline: {
          findUnique: vi.fn().mockResolvedValue(createPipelineWithSteps()),
        },
        variable: { findMany: vi.fn().mockResolvedValue([]) },
        agentRegistry: {
          findFirst: vi.fn().mockResolvedValue({
            agentId: "ag1",
            agentVersion: "1.0.0",
            endpoint: { url: "https://agent.example/run", method: "POST" },
            inputSchema: null,
            configSchema: null,
            isActive: true,
          }),
          findMany: vi.fn().mockResolvedValue([
            {
              agentId: "ag1",
              agentVersion: "1.0.0",
              domainIntegrationId: "di-1",
              endpoint: { url: "https://agent.example/run", method: "POST" },
              inputSchema: null,
              configSchema: null,
              isActive: true,
            },
          ]),
        },
        agentConfig: { findFirst: vi.fn().mockResolvedValue(null) },
      } as never,
    });

    const result = await handler(request({ pipelineId: "p-1" }));
    expect(result.status).toBe(true);
    expect(result).toMatchObject({
      data: {
        ok: true,
        invocationsRun: 0,
        runStatus: "failed",
        failedInvocationCount: 0,
      },
    });
    expect(stubs.agentJobExecution.update).toHaveBeenCalled();
    expect(stubs.manualPipelineExecution.update).toHaveBeenCalled();
  });

  it("persists a large fan-out in a single createMany call with no per-row creates", async () => {
    const FAN_OUT = 1000;
    const stubs = createExecutionPersistenceStubs();
    const enqueueMock = vi.fn().mockResolvedValue(undefined);
    const handler = createRunPipelineHandler({
      expandStepInputs: async (ctx) =>
        Array.from({ length: FAN_OUT }, (_, index) => ({
          ...ctx.input,
          _index: index,
        })),
      enqueueManualAgentInvocations: enqueueMock,
      db: {
        ...stubs,
        pipeline: {
          findUnique: vi.fn().mockResolvedValue(createPipelineWithSteps()),
        },
        variable: { findMany: vi.fn().mockResolvedValue([]) },
        agentRegistry: {
          findFirst: vi.fn().mockResolvedValue({
            agentId: "ag1",
            agentVersion: "1.0.0",
            endpoint: { url: "https://agent.example/run", method: "POST" },
            inputSchema: null,
            configSchema: null,
            isActive: true,
          }),
          findMany: vi.fn().mockResolvedValue([
            {
              agentId: "ag1",
              agentVersion: "1.0.0",
              domainIntegrationId: "di-1",
              endpoint: { url: "https://agent.example/run", method: "POST" },
              inputSchema: null,
              configSchema: null,
              isActive: true,
            },
          ]),
        },
        agentConfig: { findFirst: vi.fn().mockResolvedValue(null) },
      } as never,
    });

    const result = await handler(request({ pipelineId: "p-1" }));
    expect(result.status).toBe(true);
    expect(result).toMatchObject({ data: { ok: true, runStatus: "running" } });

    expect(stubs.agentJobExecution.createMany).toHaveBeenCalledTimes(1);
    const createManyArg = stubs.agentJobExecution.createMany.mock
      .calls[0]?.[0] as {
      data: unknown[];
    };
    expect(createManyArg.data).toHaveLength(FAN_OUT);

    expect(stubs.manualPipelineStepExecution.createMany).toHaveBeenCalledTimes(
      1,
    );
    expect(enqueueMock).toHaveBeenCalledTimes(1);
    const batch = enqueueMock.mock.calls[0]?.[0] as Array<{
      payload: { manualExecutionId: string };
    }>;
    expect(batch).toHaveLength(FAN_OUT);
  });
});

describe("defaultEnqueueManualAgentInvocations", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  const makePayload = (
    overrides: Partial<InvokeAgentJobPayload> = {},
  ): InvokeAgentJobPayload => ({
    jobId: "job-1",
    executionId: "exec-1",
    manualExecutionId: "manual-exec-1",
    pipelineId: "pipeline-1",
    pipelineStepId: "step-1",
    domainIntegrationId: "di-1",
    agentId: "data-collection",
    agentVersion: "1.0.0",
    endpointUrl: "https://agent.example/invoke",
    body: { input: {}, config: {} },
    timeoutMs: 10_800_000,
    priority: 0,
    ...overrides,
  });

  it("caps the DataQueue job timeout so a hung invoke cannot stall the processor batch", async () => {
    addJobsMock.mockResolvedValue([101]);
    editJobMock.mockResolvedValue(undefined);

    // Pipeline configured with a 3-hour agent timeout (e.g. the Data Collection Pipeline).
    const payload = makePayload({ timeoutMs: 10_800_000 });

    await defaultEnqueueManualAgentInvocations([{ payload }]);

    expect(addJobsMock).toHaveBeenCalledTimes(1);
    const jobDefs = addJobsMock.mock.calls[0]?.[0] as Array<{
      timeoutMs: number;
      payload: InvokeAgentJobPayload;
    }>;

    expect(jobDefs[0]?.timeoutMs).toBe(DEFAULT_INVOKE_AGENT_JOB_TIMEOUT_MS);
    // The agent HTTP deadline on the payload is left untouched.
    expect(jobDefs[0]?.payload.timeoutMs).toBe(10_800_000);
  });

  it("keeps the configured timeout when it is already below the cap", async () => {
    addJobsMock.mockResolvedValue([102]);
    editJobMock.mockResolvedValue(undefined);

    const payload = makePayload({ timeoutMs: 60_000 });

    await defaultEnqueueManualAgentInvocations([{ payload }]);

    const jobDefs = addJobsMock.mock.calls[0]?.[0] as Array<{
      timeoutMs: number;
    }>;

    expect(jobDefs[0]?.timeoutMs).toBe(60_000);
  });

  it("writes no substituted secret to the queue, on insert or on edit", async () => {
    // Setup
    addJobsMock.mockResolvedValue([103]);
    editJobMock.mockResolvedValue(undefined);
    const secret = "test-provider-key-value";
    const payload = makePayload({
      body: { input: {}, config: { model: { apiKey: secret } } },
    });

    // Act
    await defaultEnqueueManualAgentInvocations([{ payload }]);

    // Assert
    expect(JSON.stringify(addJobsMock.mock.calls)).not.toContain(secret);
    expect(JSON.stringify(editJobMock.mock.calls)).not.toContain(secret);
    expect(editJobMock).toHaveBeenCalledWith(103, {
      payload: expect.objectContaining({
        hermesDataQueueJobId: 103,
        sealedBody: expect.any(String),
      }),
    });
  });
});
