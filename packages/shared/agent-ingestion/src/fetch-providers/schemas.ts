import { z } from "zod";

import type { FetchProviderConfig } from "./types";

/** Web providers that support page fetching. Fetch adapters exist only for these. */
export const fetchProviderNameSchema = z.enum(["serper"]);

export type FetchProviderName = z.infer<typeof fetchProviderNameSchema>;

const fetchProviderEntryObjectSchema = z.object({
  provider: fetchProviderNameSchema,
  apiKey: z
    .string()
    .describe(
      "Provider API key or a Hermes variable placeholder such as {{SERPER_API_KEY}}.",
    ),
});

type LegacyFetchProviderEntry = {
  type?: unknown;
  authentication?: { apiKey?: unknown } | null;
};

const isLegacyFetchProviderEntry = (
  value: unknown,
): value is LegacyFetchProviderEntry =>
  typeof value === "object" &&
  value !== null &&
  !("provider" in value) &&
  typeof (value as LegacyFetchProviderEntry).type === "string";

/**
 * Rewrites a stored pre-dropdown entry into the current entry shape.
 *
 * @param value - Raw entry from stored Hermes config.
 * @returns The entry in the current shape, or `value` untouched when it already is.
 */
const normalizeLegacyFetchProviderEntry = (value: unknown): unknown => {
  if (!isLegacyFetchProviderEntry(value)) {
    return value;
  }

  return {
    provider: value.type,
    apiKey: value.authentication?.apiKey,
  };
};

/**
 * A single fetch provider entry: `{ provider, apiKey }`. Rate limit, timeout,
 * concurrency, and retry are hardcoded, not operator-tunable.
 *
 * Entries stored before the dropdown migration (`{ type, baseUrl, authentication }`)
 * are normalized in a preprocess step, which leaves the published JSON schema
 * identical to the bare object so Hermes still renders the provider dropdown.
 */
export const fetchProviderEntrySchema = z.preprocess(
  normalizeLegacyFetchProviderEntry,
  fetchProviderEntryObjectSchema,
);

export type FetchProviderEntry = z.infer<typeof fetchProviderEntrySchema>;

const RETRY = {
  maxAttempts: 1,
  baseDelayMs: 1000,
  maxDelayMs: 10_000,
} as const;

const RATE_LIMIT = { requests: 2, perSeconds: 1 } as const;

const CONCURRENCY = 1;

const TIMEOUT_MS = 45_000;

type FetchProviderDefaults = {
  baseUrl: string;
  authentication: FetchProviderConfig["authentication"];
};

const fetchProviderDefaults: Record<FetchProviderName, FetchProviderDefaults> =
  {
    serper: {
      baseUrl: "https://scrape.serper.dev",
      authentication: { type: "none", headerName: "X-API-KEY" },
    },
  };

/**
 * Expands a validated entry into the runtime config consumed by `createFetchProvider`.
 *
 * @param entry - Validated provider entry.
 * @returns Runtime fetch provider configuration with per-provider defaults applied.
 */
export const expandFetchProviderEntry = (
  entry: FetchProviderEntry,
): FetchProviderConfig => {
  const defaults = fetchProviderDefaults[entry.provider];

  return {
    type: entry.provider,
    baseUrl: defaults.baseUrl,
    authentication: { ...defaults.authentication, apiKey: entry.apiKey },
    rateLimit: RATE_LIMIT,
    concurrency: CONCURRENCY,
    timeoutMs: TIMEOUT_MS,
    retry: RETRY,
  };
};

/**
 * Expands an ordered list of entries into the runtime provider chain config.
 *
 * @param entries - Ordered provider entries; index 0 is the primary provider.
 */
export const expandFetchProviderEntries = (
  entries: readonly FetchProviderEntry[],
): FetchProviderConfig[] => entries.map(expandFetchProviderEntry);
