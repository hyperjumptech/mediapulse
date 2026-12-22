// cursor-pr-review-disable: env-variables
/**
 * Sets minimal env vars so @hermes/orchestration-database and its env schema can load in tests.
 * Tests use mocked DB; no real DB connection is made.
 */
const testDbBase = "postgresql://local:local@localhost:5432/test";
process.env.ORCHESTRATION_DATABASE_URL =
  process.env.ORCHESTRATION_DATABASE_URL ??
  `${testDbBase}?schema=orchestration`;
process.env.HERMES_INTERNAL_API_KEY =
  process.env.HERMES_INTERNAL_API_KEY ?? "test-hermes-internal-api-key";
