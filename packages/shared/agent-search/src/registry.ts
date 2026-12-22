import type { ProviderEntry } from "./schemas";
import { createSerperSearchProvider } from "./serper";

import type { SearchProvider } from "./types";

export const createSearchProvider = (entry: ProviderEntry): SearchProvider => {
  switch (entry.provider) {
    case "serper":
      return createSerperSearchProvider(entry.apiKey);
    default: {
      const exhaustiveCheck: never = entry.provider;

      throw new Error(
        `Unknown search provider: ${JSON.stringify(exhaustiveCheck)}`,
      );
    }
  }
};

export type { SearchHit, SearchProvider } from "./types";
