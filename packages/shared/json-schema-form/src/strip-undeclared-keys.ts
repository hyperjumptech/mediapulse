import type { JsonSchema } from "./types";

const KEYWORDS_DECLARING_KEYS_ELSEWHERE = [
  "$ref",
  "allOf",
  "anyOf",
  "oneOf",
  "patternProperties",
];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const stripValue = (
  schema: JsonSchema | undefined,
  value: unknown,
): unknown => {
  if (schema === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => stripValue(schema.items, item));

    return items.some((item, index) => item !== value[index]) ? items : value;
  }
  if (isPlainObject(value)) {
    return stripUndeclaredKeys(schema, value);
  }

  return value;
};

export const stripUndeclaredKeys = (
  schema: JsonSchema,
  value: Record<string, unknown>,
): Record<string, unknown> => {
  const properties = schema.properties ?? {};
  const isClosed =
    schema.additionalProperties === false &&
    !KEYWORDS_DECLARING_KEYS_ELSEWHERE.some((keyword) => keyword in schema);
  const undeclaredSchema =
    typeof schema.additionalProperties === "object"
      ? schema.additionalProperties
      : undefined;

  const entries = Object.entries(value);
  const keptEntries = entries
    .filter(([key]) => !isClosed || Object.hasOwn(properties, key))
    .map(([key, entry]): [string, unknown] => [
      key,
      stripValue(
        Object.hasOwn(properties, key) ? properties[key] : undeclaredSchema,
        entry,
      ),
    ]);

  const isUnchanged =
    keptEntries.length === entries.length &&
    keptEntries.every(([key, entry]) => entry === value[key]);

  return isUnchanged ? value : Object.fromEntries(keptEntries);
};
