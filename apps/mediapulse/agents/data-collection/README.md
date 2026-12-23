# Data collection agent

Collects web sources for a ticker through one linear pipeline:

```
get queries → search → fetch → filter → save  (repeat until the daily target)
```

Search and fetch each run over a round-robin pool of Serper entries with failover. The filter drops duplicates, thin content, and stale pages cheaply, then judges relevance with
an LLM against the agent contract brief (falling back to keyword matching). Results are
persisted to the Agent Data API.

## Configuration

An empty `{}` validates into the recommended end-to-end setup; override only what you need.

### Hermes variables

Create these variables in Hermes so placeholder defaults resolve at run time:

| Variable         | Used for                         |
| ---------------- | -------------------------------- |
| `SERPER_API_KEY` | Serper search and fetch provider |

If a variable is missing, the literal `{{NAME}}` is passed through and the affected provider
fails with a clear auth error.

### Sections

1. **web_search** — round-robin search provider pool of `{ provider: "serper", apiKey }` entries.
2. **web_search_locales** — `{ gl, hl }` locales the query fans out across. Serper uses `gl` as the
   search country and `hl` as the search language.
3. **collection** — `targetSavedSources` (default 15) and `maxRounds` (default 3) for the repeat loop.

Freshness (7-day window), the dead-URL cache, and the per-host error breaker are always on with
internal defaults and have no config knobs.

### Example

Saving `{}` runs the recommended pipeline. To search an extra country and lower the daily target:

```json
{
  "web_search_locales": [
    { "gl": "id", "hl": "id" },
    { "gl": "us", "hl": "en" }
  ],
  "collection": { "targetSavedSources": 8 }
}
```

See `config.example.jsonc` for the full default shape with placeholders.

### Breaking change

The previous config surface (`providers`, `gates`, `resilience`, `runPolicy`, per-provider transport
knobs) is no longer accepted. Stored configs must be re-saved against the new schema; unknown keys are
stripped by Zod and fall back to defaults. Saving a config in Hermes also drops the keys the schema does
not declare. Their values are not carried over, so re-enter any custom tuning under the new keys.
