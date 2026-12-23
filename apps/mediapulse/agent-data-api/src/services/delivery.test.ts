/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Row shape for `userTicker.findMany({ include: { user: true } })` (Prisma 7 does not export `GetPayload` here).
 */
type UserTickerWithUserRow = {
  id: string;
  userId: string;
  tickerId: string;
  enabled: boolean;
  language: "en" | "id";
  createdAt: Date;
  updatedAt: Date;
  user: {
    id: string;
    email: string;
    name: string | null;
    enabled: boolean;
    createdAt: Date;
    updatedAt: Date;
  };
};

vi.mock("@mediapulse/database", () => ({
  prisma: {
    newsletter: { findFirst: vi.fn() },
    userTicker: { findMany: vi.fn() },
    newsletterDeliveryCheckpoint: { findMany: vi.fn(), count: vi.fn() },
    day1NewsletterDispatch: { findMany: vi.fn() },
  },
}));

describe("getDeliveryData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns empty newsletter payload when no newsletter exists for ticker", async () => {
    const { prisma } = await import("@mediapulse/database");
    vi.mocked(prisma.newsletter.findFirst).mockResolvedValue(null);

    const { getDeliveryData } = await import("./delivery.js");
    const result = await getDeliveryData({ tickerId: "ticker-1" });

    expect(result).toEqual({
      newsletter: null,
      subscribers: [],
      deliveredUserTickerIds: [],
      day1FirstIssueUserTickerIds: [],
    });
    expect(prisma.userTicker.findMany).not.toHaveBeenCalled();
  });

  it.each([
    { input: { tickerId: "ticker-1" }, kind: "daily" },
    {
      input: { tickerId: "ticker-1", kind: "weekly" as const },
      kind: "weekly",
    },
  ])("reads only $kind newsletters", async ({ input, kind }) => {
    // Setup
    const { prisma } = await import("@mediapulse/database");
    vi.mocked(prisma.newsletter.findFirst).mockResolvedValue(null);
    const { getDeliveryData } = await import("./delivery.js");

    // Act
    await getDeliveryData(input);

    // Assert
    expect(prisma.newsletter.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tickerId: "ticker-1", kind } }),
    );
  });

  it("returns newsletter with translations, subscribers with language, and checkpoint ids", async () => {
    const { prisma } = await import("@mediapulse/database");
    const newsletter = {
      id: "n1",
      subject: "Subj",
      description: null,
      content: "Body",
      tickerId: "t1",
      model: null,
      agentVersion: null,
      configVersion: null,
      promptHash: null,
      configSnapshotId: null,
      promptTokens: null,
      completionTokens: null,
      totalTokens: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      ticker: { symbol: "ZZAA" },
      translations: [
        {
          id: "tr1",
          newsletterId: "n1",
          language: "id" as const,
          subject: "Subjek",
          content: "Isi",
          model: null,
          promptTokens: null,
          completionTokens: null,
          totalTokens: null,
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      ],
    };
    vi.mocked(prisma.newsletter.findFirst).mockResolvedValue(
      newsletter as unknown as Awaited<
        ReturnType<typeof prisma.newsletter.findFirst>
      >,
    );
    vi.mocked(prisma.newsletterDeliveryCheckpoint.findMany).mockResolvedValue([
      {
        id: "cp1",
        newsletterId: "n1",
        userTickerId: "ut2",
        deliveredAt: new Date(),
        resendEmailId: null,
      },
    ]);
    const rows: UserTickerWithUserRow[] = [
      {
        id: "ut1",
        userId: "u1",
        tickerId: "t1",
        enabled: true,
        language: "en",
        createdAt: new Date(),
        updatedAt: new Date(),
        user: {
          id: "u1",
          email: "a@example.com",
          name: "A",
          enabled: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
      {
        id: "ut2",
        userId: "u2",
        tickerId: "t1",
        enabled: true,
        language: "id",
        createdAt: new Date(),
        updatedAt: new Date(),
        user: {
          id: "u2",
          email: "b@example.com",
          name: null,
          enabled: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
    ];
    vi.mocked(prisma.userTicker.findMany).mockResolvedValue(
      rows as unknown as Awaited<ReturnType<typeof prisma.userTicker.findMany>>,
    );

    const { getDeliveryData } = await import("./delivery.js");
    const result = await getDeliveryData({ tickerId: "t1" });

    expect(prisma.userTicker.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tickerId: "t1",
          enabled: true,
          user: { enabled: true },
        },
      }),
    );
    expect(result).toEqual({
      newsletter: {
        id: "n1",
        subject: "Subj",
        content: "Body",
        symbol: "ZZAA",
        translations: [{ language: "id", subject: "Subjek", content: "Isi" }],
      },
      subscribers: [
        { userTickerId: "ut1", email: "a@example.com", language: "en" },
        { userTickerId: "ut2", email: "b@example.com", language: "id" },
      ],
      deliveredUserTickerIds: ["ut2"],
      day1FirstIssueUserTickerIds: [],
    });
    expect(prisma.day1NewsletterDispatch.findMany).not.toHaveBeenCalled();
  });

  it("names the day-1 first-issue subscriber when the run comes from a bootstrap dispatch", async () => {
    const { prisma } = await import("@mediapulse/database");
    const newsletter = {
      id: "n1",
      subject: "S",
      content: "C",
      tickerId: "t1",
      createdAt: new Date(),
      updatedAt: new Date(),
      ticker: { symbol: "ZZAB" },
      translations: [],
    };
    vi.mocked(prisma.newsletter.findFirst).mockResolvedValue(
      newsletter as unknown as Awaited<
        ReturnType<typeof prisma.newsletter.findFirst>
      >,
    );
    vi.mocked(prisma.newsletterDeliveryCheckpoint.findMany).mockResolvedValue(
      [],
    );
    vi.mocked(prisma.userTicker.findMany).mockResolvedValue([]);
    vi.mocked(prisma.day1NewsletterDispatch.findMany).mockResolvedValue([
      { userTickerId: "ut-new", userTicker: { userId: "u-new" } },
    ] as unknown as Awaited<
      ReturnType<typeof prisma.day1NewsletterDispatch.findMany>
    >);
    vi.mocked(prisma.newsletterDeliveryCheckpoint.count).mockResolvedValue(0);

    const { getDeliveryData } = await import("./delivery.js");
    const result = await getDeliveryData({
      tickerId: "t1",
      scheduleExecutionId: "trigger-execution-1",
    });

    expect(result.day1FirstIssueUserTickerIds).toEqual(["ut-new"]);
    expect(prisma.day1NewsletterDispatch.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { hermesExecutionId: "trigger-execution-1", tickerId: "t1" },
      }),
    );
  });

  it("filters out empty emails", async () => {
    const { prisma } = await import("@mediapulse/database");
    const newsletter = {
      id: "n1",
      subject: "S",
      description: null,
      content: "C",
      tickerId: "t1",
      model: null,
      agentVersion: null,
      configVersion: null,
      promptHash: null,
      configSnapshotId: null,
      promptTokens: null,
      completionTokens: null,
      totalTokens: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ticker: { symbol: "ZZAB" },
      translations: [],
    };
    vi.mocked(prisma.newsletter.findFirst).mockResolvedValue(
      newsletter as unknown as Awaited<
        ReturnType<typeof prisma.newsletter.findFirst>
      >,
    );
    vi.mocked(prisma.newsletterDeliveryCheckpoint.findMany).mockResolvedValue(
      [],
    );
    const rows: UserTickerWithUserRow[] = [
      {
        id: "ut1",
        userId: "u1",
        tickerId: "t1",
        enabled: true,
        language: "en",
        createdAt: new Date(),
        updatedAt: new Date(),
        user: {
          id: "u1",
          email: "",
          name: null,
          enabled: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      },
    ];
    vi.mocked(prisma.userTicker.findMany).mockResolvedValue(
      rows as unknown as Awaited<ReturnType<typeof prisma.userTicker.findMany>>,
    );

    const { getDeliveryData } = await import("./delivery.js");
    const result = await getDeliveryData({ tickerId: "t1" });

    expect(result?.subscribers).toEqual([]);
  });
});
