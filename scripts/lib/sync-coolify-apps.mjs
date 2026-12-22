import { randomBytes } from "node:crypto";

const HERMES_ENV = "packages/hermes/env/src/";
const MEDIAPULSE_ENV = "packages/mediapulse/env/src/";

const AGENT_NAMES = [
  "article-analysis",
  "content-generation",
  "data-collection",
  "delivery",
  "knowledge-ingestion",
  "newsletter-feedback",
  "page-collection",
  "query-analysis",
  "ticker-echo",
  "user-registration",
];

export const PUBLIC_URLS = {
  "app-hermes": "https://hermes.mediapulse.hyperjump.tech",
  "app-user-registration": "https://register.mediapulse.hyperjump.tech",
};

const HERMES_APP_SCHEMAS = [
  `${HERMES_ENV}index.ts`,
  `${HERMES_ENV}orchestration-database.ts`,
];

export const COOLIFY_APPS = {
  "app-agent-auth-api": HERMES_APP_SCHEMAS,
  "app-agent-registry-api": HERMES_APP_SCHEMAS,
  "app-hermes": HERMES_APP_SCHEMAS,
  "app-hermes-worker": [
    `${HERMES_ENV}hermes-worker.ts`,
    `${HERMES_ENV}orchestration-database.ts`,
  ],
  "app-domain-api": [`${MEDIAPULSE_ENV}index.ts`],
  "app-agent-data-api": [`${MEDIAPULSE_ENV}index.ts`],
  "app-user-registration": [`${MEDIAPULSE_ENV}app-user-registration.ts`],
  ...Object.fromEntries(
    AGENT_NAMES.map((name) => [
      `agent-${name}`,
      [`${MEDIAPULSE_ENV}agents-${name}.ts`],
    ]),
  ),
};

export const GENERATED_SECRET_KEYS = [
  "HERMES_INTERNAL_API_KEY",
  "AGENT_AUTH_JWT_SECRET",
  "HERMES_MCP_API_KEY_PEPPER",
  "UNSUBSCRIBE_SECRET",
  "REGISTRATION_CONFIRM_SECRET",
];

export function internalUrl(appName) {
  return `http://${appName}:80`;
}

export const FIXED_VALUES = {
  PORT: "80",
  NODE_ENV: "production",
  HERMES_DASHBOARD_DEFAULT_TIME_ZONE: "Asia/Jakarta",
  DOMAIN_INTEGRATION_NAME: "Mediapulse",
  AGENT_AUTH_API_URL: internalUrl("app-agent-auth-api"),
  AGENT_DATA_API_URL: internalUrl("app-agent-data-api"),
  AGENT_REGISTRY_URL: internalUrl("app-agent-registry-api"),
  HERMES_API_URL: internalUrl("app-hermes"),
  MEDIAPULSE_API_URL: internalUrl("app-domain-api"),
  HERMES_DASHBOARD_PUBLIC_URL: PUBLIC_URLS["app-hermes"],
  USER_REGISTRATION_PUBLIC_URL: PUBLIC_URLS["app-user-registration"],
  UNSUBSCRIBE_BASE_URL: PUBLIC_URLS["app-user-registration"],
};

function objectBody(source, property) {
  const start = source.match(new RegExp(`\\n\\s*${property}\\s*:\\s*\\{`));
  if (!start) return "";
  let depth = 0;
  const from = start.index + start[0].length - 1;
  for (let index = from; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(from + 1, index);
  }
  return "";
}

export function readSchemaKeys(source) {
  const body = `${objectBody(source, "server")}\n${objectBody(source, "client")}`;
  return [...body.matchAll(/^\s+([A-Z][A-Z0-9_]+):/gm)].map(
    (match) => match[1],
  );
}

export function parseProdEnv(text) {
  const values = {};
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    const separator = line.indexOf("=");
    if (separator <= 0 || line.trimStart().startsWith("#")) continue;
    let value = line.slice(separator + 1);
    if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1).replaceAll("'\\''", "'");
    }
    values[line.slice(0, separator)] = value;
  }
  return values;
}

export function formatProdEnvLine(key, value) {
  return `${key}='${value.replaceAll("'", "'\\''")}'`;
}

export function missingGeneratedSecrets(secrets) {
  return GENERATED_SECRET_KEYS.filter((key) => !secrets[key]);
}

export function generateSecret() {
  return randomBytes(48).toString("base64");
}

export function buildAppEnv(appName, keys, secrets) {
  const values = {
    ...FIXED_VALUES,
    AGENT_PUBLIC_URL: internalUrl(appName),
    NEXT_PUBLIC_REGISTRATION_EMAIL: secrets.REGISTRATION_EMAIL ?? "",
    ...secrets,
  };
  const env = {};
  const unset = [];
  for (const key of new Set(keys)) {
    if (values[key]) env[key] = values[key];
    else unset.push(key);
  }
  return { env, unset };
}

export function staleEnvVariables(currentVariables, schemaKeys) {
  const wanted = new Set(schemaKeys);
  return currentVariables.filter(
    (variable) => !variable.is_coolify && !wanted.has(variable.key),
  );
}

export function changedEnvKeys(currentVariables, desiredEnv) {
  const current = new Map(
    currentVariables
      .filter((variable) => !variable.is_preview)
      .map((variable) => [variable.key, variable.value]),
  );
  return Object.keys(desiredEnv).filter(
    (key) => current.get(key) !== desiredEnv[key],
  );
}

export function secretsSetOnlyInCoolify(missingKeys, coolifyVariables) {
  const inCoolify = new Set(
    coolifyVariables
      .filter((variable) => variable.value)
      .map((variable) => variable.key),
  );
  return missingKeys.filter((key) => inCoolify.has(key));
}

export function appendProdEnvLines(currentText, lines) {
  const separator =
    currentText === "" || currentText.endsWith("\n") ? "" : "\n";
  return `${separator}${lines.join("\n")}\n`;
}
