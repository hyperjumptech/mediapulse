import { z } from "zod";

export const providerNameSchema = z.enum(["serper"]);

export type ProviderName = z.infer<typeof providerNameSchema>;

export const providerEntrySchema = z.object({
  provider: providerNameSchema,
  apiKey: z.string(),
});

export type ProviderEntry = z.infer<typeof providerEntrySchema>;

export const localeSchema = z.object({
  gl: z.string().describe("Search country code (Serper `gl`)."),
  hl: z.string().describe("Search language code (Serper `hl`)."),
});

export type SearchLocale = z.infer<typeof localeSchema>;
