import { createSerperFetchProvider } from "./serper";

import type { FetchProvider, FetchProviderConfig } from "./types";

export type { FetchProviderConfig } from "./types";

/**
 * Instantiates a fetch provider adapter from runtime configuration.
 *
 * @param config - Provider configuration including the `type` discriminator.
 */
export const createFetchProvider = (
  config: FetchProviderConfig,
): FetchProvider => {
  switch (config.type) {
    case "serper":
      return createSerperFetchProvider(config);
    default:
      throw new Error(`Unknown fetch provider type: ${config.type}`);
  }
};

/**
 * Builds an ordered provider chain from configuration entries.
 *
 * @param configs - Ordered provider configs; index 0 is the primary provider.
 */
export const createFetchProviderChain = (
  configs: FetchProviderConfig[],
): FetchProvider[] => configs.map(createFetchProvider);
