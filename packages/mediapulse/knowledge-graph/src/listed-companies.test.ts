import { describe, expect, it } from "vitest";

import {
  LISTED_COMPANIES_QUERY,
  loadListedCompanies,
} from "./listed-companies";
import type { SparqlBinding } from "./organon-sparql-client";

const literal = (value: string) => ({ type: "literal", value });

const row = (values: Record<string, string>): SparqlBinding =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [name, literal(value)]),
  );

const runSparqlReturning = (rows: SparqlBinding[]) => {
  const queries: string[] = [];
  const runSparql = async (query: string) => {
    queries.push(query);

    return rows;
  };

  return { runSparql, queries };
};

describe("loadListedCompanies", () => {
  it("sends the listed companies query", async () => {
    const { runSparql, queries } = runSparqlReturning([
      row({
        ticker: "ZZAB",
        label: "Contoh Dua",
        legalName: "PT Contoh Dua Tbk",
      }),
    ]);

    await loadListedCompanies(runSparql);

    expect(queries).toEqual([LISTED_COMPANIES_QUERY]);
  });

  it("names each company by its legal name and falls back to its label", async () => {
    const { runSparql } = runSparqlReturning([
      row({
        ticker: " zzab ",
        label: "Contoh Dua",
        legalName: "  PT Contoh Dua Tbk ",
      }),
      row({ ticker: "ZZAA", label: "  Contoh Satu  " }),
      row({ ticker: "ZZAC", label: "Contoh Tiga", legalName: "   " }),
    ]);

    const companies = await loadListedCompanies(runSparql);

    expect(companies).toEqual([
      { symbol: "ZZAA", name: "Contoh Satu" },
      { symbol: "ZZAB", name: "PT Contoh Dua Tbk" },
      { symbol: "ZZAC", name: "Contoh Tiga" },
    ]);
  });

  it("skips rows without a symbol or a name", async () => {
    const { runSparql } = runSparqlReturning([
      row({ ticker: "  ", label: "No Symbol Tbk" }),
      row({ ticker: "NONAME", label: "  " }),
      row({ label: "Missing Ticker Tbk" }),
      row({ ticker: "ZZAD", label: "Contoh Empat" }),
    ]);

    const companies = await loadListedCompanies(runSparql);

    expect(companies).toEqual([{ symbol: "ZZAD", name: "Contoh Empat" }]);
  });

  it("keeps one entry per symbol and prefers a legal name over a label", async () => {
    const { runSparql } = runSparqlReturning([
      row({ ticker: "ZZAC", label: "Contoh Tiga" }),
      row({
        ticker: "zzac",
        label: "Tiga",
        legalName: "PT Contoh Tiga Sampel Tbk",
      }),
      row({ ticker: "ZZAC", label: "Contoh Tiga Sampel" }),
    ]);

    const companies = await loadListedCompanies(runSparql);

    expect(companies).toEqual([
      { symbol: "ZZAC", name: "PT Contoh Tiga Sampel Tbk" },
    ]);
  });

  it("picks the same name whatever order the rows arrive in", async () => {
    const rows = [
      row({ ticker: "ZZAE", label: "Contoh Lima Indonesia" }),
      row({ ticker: "ZZAE", label: "Contoh Abadi Lima Indonesia" }),
    ];
    const forward = runSparqlReturning(rows);
    const reversed = runSparqlReturning([...rows].reverse());

    const forwardCompanies = await loadListedCompanies(forward.runSparql);
    const reversedCompanies = await loadListedCompanies(reversed.runSparql);

    expect(forwardCompanies).toEqual([
      { symbol: "ZZAE", name: "Contoh Abadi Lima Indonesia" },
    ]);
    expect(reversedCompanies).toEqual(forwardCompanies);
  });

  it("throws when the knowledge graph lists no usable company", async () => {
    const { runSparql } = runSparqlReturning([row({ ticker: "", label: "" })]);

    await expect(loadListedCompanies(runSparql)).rejects.toThrow(
      "no listed companies",
    );
  });
});
