/** @vitest-environment node */

import { describe, expect, it } from "vitest";

import { HostErrorTracker } from "./host-error-tracker";

describe("HostErrorTracker", () => {
  const breakerConfig = {
    enabled: true,
    minAttempts: 5,
    errorRateThreshold: 0.5,
  };

  it("marks media.example.com skipped after 4 successes and 5 failures", () => {
    const tracker = new HostErrorTracker(breakerConfig);

    for (let index = 0; index < 4; index += 1) {
      tracker.record("media.example.com", true);
    }
    for (let index = 0; index < 5; index += 1) {
      tracker.record("media.example.com", false);
    }

    expect(tracker.isSkipped("media.example.com")).toBe(true);
  });

  it("does not change verdict after host is already skipped", () => {
    const tracker = new HostErrorTracker(breakerConfig);

    for (let index = 0; index < 4; index += 1) {
      tracker.record("media.example.com", true);
    }
    for (let index = 0; index < 5; index += 1) {
      tracker.record("media.example.com", false);
    }

    tracker.record("media.example.com", true);
    tracker.record("media.example.com", false);

    expect(tracker.isSkipped("media.example.com")).toBe(true);
  });

  it("does not skip a host with fewer than minAttempts", () => {
    const tracker = new HostErrorTracker(breakerConfig);

    for (let index = 0; index < 3; index += 1) {
      tracker.record("news.example.co.id", false);
    }

    expect(tracker.isSkipped("news.example.co.id")).toBe(false);
  });

  it("is a no-op when disabled", () => {
    const tracker = new HostErrorTracker({
      ...breakerConfig,
      enabled: false,
    });

    for (let index = 0; index < 10; index += 1) {
      tracker.record("media.example.com", false);
    }

    expect(tracker.isSkipped("media.example.com")).toBe(false);
  });
});
