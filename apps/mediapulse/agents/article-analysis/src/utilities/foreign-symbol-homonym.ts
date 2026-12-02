import type { AnalysisTickerContext } from "@workspace/agent-data-api-contract";
import { FOREIGN_EXCHANGE_CODES } from "@workspace/agent-ingestion";

const MIN_SYMBOL_CHARS = 3;

const MAX_SYMBOL_CHARS = 6;

const FOREIGN_CORPORATE_SUFFIXES = [
  "Inc",
  "Corp",
  "Corporation",
  "Company",
  "Co",
  "Ltd",
  "Limited",
  "LLC",
  "LP",
  "PLC",
  "AG",
  "SE",
  "NV",
  "N\\.V",
  "SA",
  "S\\.A",
  "AB",
  "AS",
  "Oyj",
  "Holdings",
  "Group",
];

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isIdxSymbol = (symbol: string): boolean =>
  new RegExp(`^[A-Z]{${MIN_SYMBOL_CHARS},${MAX_SYMBOL_CHARS}}$`).test(symbol);

const exchangeQualified = (text: string, symbol: string): boolean =>
  new RegExp(
    `\\b(?:${FOREIGN_EXCHANGE_CODES.join("|")})\\s*[:.]\\s*${escapeRegExp(symbol)}\\b`,
    "i",
  ).test(text);

const boundToForeignCompany = (text: string, symbol: string): boolean =>
  new RegExp(
    `\\b(?:${FOREIGN_CORPORATE_SUFFIXES.join("|")})\\.?,?\\s*\\(\\s*(?:[A-Z]{2,12}\\s*[:.]\\s*)?${escapeRegExp(symbol)}\\s*\\)`,
    "i",
  ).test(text);

export const namesForeignSymbolHomonym = (
  text: string,
  ticker: AnalysisTickerContext | null,
): boolean => {
  if (ticker === null || text.trim().length === 0) {
    return false;
  }
  const symbol = ticker.symbol.trim().toUpperCase();
  if (!isIdxSymbol(symbol)) {
    return false;
  }

  return exchangeQualified(text, symbol) || boundToForeignCompany(text, symbol);
};
