/** @vitest-environment node */
import { describe, expect, it } from "vitest";
import { computeNextRunAt, type ScheduleForNextRun } from "./next-run-at";

describe("computeNextRunAt", () => {
  it("returns null for once repeat", () => {
    const schedule: ScheduleForNextRun = {
      repeat: "once",
      cronExpression: "0 6 * * *",
      interval: null,
      timezone: "UTC",
      nextRunAt: null,
    };

    const result = computeNextRunAt(schedule, new Date("2024-06-01T00:00:00Z"));

    expect(result).toBeNull();
  });

  it("returns next run for repeating cron when parser succeeds", () => {
    const schedule: ScheduleForNextRun = {
      repeat: "repeating",
      cronExpression: "0 6 * * *",
      interval: null,
      timezone: "UTC",
      nextRunAt: null,
    };
    const after = new Date("2024-06-01T00:00:00Z");

    const result = computeNextRunAt(schedule, after);

    expect(result).toEqual(new Date("2024-06-01T06:00:00Z"));
  });

  it("reads the cron expression in the schedule's time zone", () => {
    const schedule: ScheduleForNextRun = {
      repeat: "repeating",
      cronExpression: "0 7 * * *",
      interval: null,
      timezone: "Asia/Jakarta",
      nextRunAt: null,
    };

    const result = computeNextRunAt(schedule, new Date("2024-06-01T01:00:00Z"));

    expect(result).toEqual(new Date("2024-06-02T00:00:00Z"));
  });

  it("returns null for a cron expression that cannot be parsed", () => {
    const schedule: ScheduleForNextRun = {
      repeat: "repeating",
      cronExpression: "not a cron",
      interval: null,
      timezone: "UTC",
      nextRunAt: null,
    };

    const result = computeNextRunAt(schedule, new Date("2024-06-01T00:00:00Z"));

    expect(result).toBeNull();
  });

  it("returns next run for repeating interval", () => {
    const schedule: ScheduleForNextRun = {
      repeat: "repeating",
      cronExpression: null,
      interval: 3600000,
      timezone: "UTC",
      nextRunAt: new Date("2024-06-01T10:00:00Z"),
    };
    const after = new Date("2024-06-01T09:00:00Z");

    const result = computeNextRunAt(schedule, after);

    expect(result).not.toBeNull();
    expect(result!.getTime()).toBe(new Date("2024-06-01T11:00:00Z").getTime());
  });
});
