const LABOUR =
  "(?:workers?|employees?|staff|personnel|labou?rers?|pekerja|karyawan|pegawai|buruh|tenaga kerja)";

const COUNT =
  "(\\d{1,3}(?:[.,]\\d{3})+(?!\\d)|\\d+(?:[.,]\\d+)?\\s*(?:thousand|ribu|million|juta))";

const COUNTED_LABOUR = `${COUNT}[^.;,\\d]{0,30}?\\b${LABOUR}\\b`;

const LABOUR_POOL_PATTERNS = [
  new RegExp(
    `\\b(?:availability|available(?!\\s+(?:for|to)\\b)|ketersediaan|tersedia(?!\\s+(?:bagi|untuk)\\b)|potensi)\\b[^.;,\\d]{0,30}?${COUNTED_LABOUR}`,
    "gi",
  ),
  new RegExp(
    `${COUNTED_LABOUR}[^.;,\\d]{0,20}?\\b(?:available|tersedia)\\b`,
    "gi",
  ),
];

const STAFFING_PATTERNS = [
  new RegExp(
    `\\b(?:employ(?:s|ed|ing)?|hir(?:es?|ed|ing)|workforce of|mempekerjakan|menyerap)\\b[^.;\\d]{0,40}?${COUNT}`,
    "gi",
  ),
  new RegExp(
    `\\b(?:has|have|had|boasts?|memiliki|punya)\\b(?![^.;\\d]{0,30}\\b(?:access|pool|akses)\\b)[^.;\\d]{0,30}?${COUNTED_LABOUR}`,
    "gi",
  ),
  new RegExp(
    `${COUNTED_LABOUR}[^.;,\\d]{0,20}?\\b(?:employed|hired|dipekerjakan)\\b`,
    "gi",
  ),
];

const SCALE_MULTIPLIERS = new Map([
  ["thousand", 1_000],
  ["ribu", 1_000],
  ["million", 1_000_000],
  ["juta", 1_000_000],
]);

const countValue = (raw: string): number => {
  const scaleWord = raw.toLowerCase().match(/[a-z]+$/)?.[0] ?? "";
  const multiplier = SCALE_MULTIPLIERS.get(scaleWord);

  return multiplier === undefined
    ? Number(raw.replace(/[.,]/g, ""))
    : Math.round(Number.parseFloat(raw.replace(",", ".")) * multiplier);
};

const countsMatching = (text: string, patterns: RegExp[]): Set<number> =>
  new Set(
    patterns.flatMap((pattern) =>
      [...text.matchAll(pattern)].map((match) => countValue(match[1] ?? "")),
    ),
  );

export const claimsAvailableLabourAsStaff = (
  point: string,
  sourceText: string,
): boolean => {
  const statedInPointAsPool = countsMatching(point, LABOUR_POOL_PATTERNS);
  const statedInSourceAsPool = countsMatching(sourceText, LABOUR_POOL_PATTERNS);
  const statedInSourceAsStaff = countsMatching(sourceText, STAFFING_PATTERNS);

  return [...countsMatching(point, STAFFING_PATTERNS)].some(
    (count) =>
      statedInSourceAsPool.has(count) &&
      !statedInSourceAsStaff.has(count) &&
      !statedInPointAsPool.has(count),
  );
};
