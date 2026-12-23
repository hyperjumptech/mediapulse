import { describe, expect, it } from "vitest";

import { stripUndeclaredKeys } from "./strip-undeclared-keys";
import type { JsonSchema } from "./types";

const closedSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    search: {
      type: "object",
      additionalProperties: false,
      properties: { baseUrl: { type: "string" } },
    },
    fetchBudget: { type: "number" },
    rules: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: { name: { type: "string" } },
      },
    },
  },
};

describe("stripUndeclaredKeys", () => {
  it("drops undeclared keys at the top level, in nested objects and in array items", () => {
    const result = stripUndeclaredKeys(closedSchema, {
      webSearch: { baseUrl: "https://old.example" },
      search: { baseUrl: "https://new.example", legacyKey: true },
      rules: [{ name: "first", weight: 1 }],
    });

    expect(result).toEqual({
      search: { baseUrl: "https://new.example" },
      rules: [{ name: "first" }],
    });
  });

  it("returns the same reference when every key is declared", () => {
    const value = { search: { baseUrl: "a" }, rules: [{ name: "first" }] };

    expect(stripUndeclaredKeys(closedSchema, value)).toBe(value);
  });

  it("keeps a declared key whose value has the wrong type", () => {
    const value = { fetchBudget: "{{params.fetchBudget}}", rules: "none" };

    expect(stripUndeclaredKeys(closedSchema, value)).toEqual(value);
  });

  it("keeps extra keys when the schema allows them", () => {
    const openSchema: JsonSchema = {
      type: "object",
      properties: { name: { type: "string" } },
    };
    const value = { name: "a", extra: 1 };

    expect(stripUndeclaredKeys(openSchema, value)).toEqual(value);
  });

  it("keeps the dynamic keys of a record and strips inside their values", () => {
    const recordSchema: JsonSchema = {
      type: "object",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        properties: { limit: { type: "number" } },
      },
    };

    expect(
      stripUndeclaredKeys(recordSchema, { daily: { limit: 1, stale: 2 } }),
    ).toEqual({ daily: { limit: 1 } });
  });

  it("leaves union values untouched", () => {
    const unionSchema: JsonSchema = {
      type: "object",
      additionalProperties: false,
      properties: {
        provider: {
          anyOf: [
            {
              type: "object",
              additionalProperties: false,
              properties: { kind: { const: "a" } },
            },
          ],
        },
      },
    };
    const value = { provider: { kind: "b", region: "x" } };

    expect(stripUndeclaredKeys(unionSchema, value)).toEqual(value);
  });

  it("keeps extra keys when the closed schema also declares keys by pattern", () => {
    const patternSchema = {
      type: "object",
      additionalProperties: false,
      properties: { name: { type: "string" } },
      patternProperties: { "^x-": { type: "string" } },
    } as JsonSchema;
    const value = { name: "a", "x-region": "b" };

    expect(stripUndeclaredKeys(patternSchema, value)).toEqual(value);
  });
});
