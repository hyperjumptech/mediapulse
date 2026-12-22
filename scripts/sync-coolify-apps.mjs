import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  COOLIFY_APPS,
  PUBLIC_URLS,
  appendProdEnvLines,
  buildAppEnv,
  changedEnvKeys,
  formatProdEnvLine,
  generateSecret,
  missingGeneratedSecrets,
  parseProdEnv,
  readSchemaKeys,
  secretsSetOnlyInCoolify,
  staleEnvVariables,
} from "./lib/sync-coolify-apps.mjs";

const PROD_ENV_PATH = "/etc/mediapulse/prod.env";
const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

const { values: options } = parseArgs({
  options: {
    host: { type: "string", default: "mediapulse-prod" },
    "coolify-url": { type: "string", default: "http://10.9.0.1:8000" },
    "token-file": {
      type: "string",
      default: path.join(homedir(), "vpn", "coolify-token"),
    },
    project: { type: "string", default: "eel26pkrcdnjzm1asmdbnpu6" },
    server: { type: "string", default: "ir4iaa9wwta9vqjmlfo8ryjx" },
    only: { type: "string" },
    "dry-run": { type: "boolean", default: false },
  },
});

const dryRun = options["dry-run"];
const token = readFileSync(options["token-file"], "utf8").trim();
const only = options.only ? new Set(options.only.split(",")) : null;

function onServer(command, input) {
  return execFileSync("ssh", [options.host, command], {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "inherit"],
  });
}

async function coolify(method, apiPath, body) {
  const response = await fetch(`${options["coolify-url"]}/api/v1${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    throw new Error(
      `${method} ${apiPath} failed: ${response.status} ${response.statusText}`,
    );
  }
  return response.status === 204 ? null : response.json();
}

const prodEnvText = onServer(`sudo cat ${PROD_ENV_PATH}`);
const secrets = parseProdEnv(prodEnvText);

const existing = new Map(
  (await coolify("GET", "/applications")).map((app) => [app.name, app]),
);

const apps = [];
for (const [name, schemaFiles] of Object.entries(COOLIFY_APPS)) {
  if (only && !only.has(name)) continue;
  const uuid = existing.get(name)?.uuid;
  apps.push({
    name,
    uuid,
    keys: schemaFiles.flatMap((file) =>
      readSchemaKeys(readFileSync(path.join(REPO_ROOT, file), "utf8")),
    ),
    current: uuid ? await coolify("GET", `/applications/${uuid}/envs`) : [],
  });
}

const toGenerate = missingGeneratedSecrets(secrets);
const onlyInCoolify = secretsSetOnlyInCoolify(
  toGenerate,
  apps.flatMap((app) => app.current),
);
if (onlyInCoolify.length > 0) {
  console.error(
    `${onlyInCoolify.join(", ")} missing from ${PROD_ENV_PATH} but set in Coolify. Copy them into ${PROD_ENV_PATH} first, so they are not replaced.`,
  );
  process.exit(1);
}

if (toGenerate.length > 0) {
  const lines = toGenerate.map((key) => {
    secrets[key] = generateSecret();
    return formatProdEnvLine(key, secrets[key]);
  });
  if (!dryRun) {
    onServer(
      `sudo cp ${PROD_ENV_PATH} ${PROD_ENV_PATH}.bak-$(date -u +%Y%m%dT%H%M%SZ) && sudo tee -a ${PROD_ENV_PATH} >/dev/null`,
      appendProdEnvLines(prodEnvText, lines),
    );
  }
  console.log(
    `${dryRun ? "Would generate" : "Generated"} ${toGenerate.join(", ")} into ${PROD_ENV_PATH}. Copy them into the password manager.`,
  );
}

for (const app of apps) {
  const { env, unset } = buildAppEnv(app.name, app.keys, secrets);
  const stale = staleEnvVariables(app.current, app.keys);
  const changed = changedEnvKeys(app.current, env);

  if (!dryRun) {
    const uuid =
      app.uuid ??
      (
        await coolify("POST", "/applications/dockerimage", {
          project_uuid: options.project,
          server_uuid: options.server,
          environment_name: "production",
          name: app.name,
          docker_registry_image_name: `ghcr.io/hyperjumptech/${app.name}`,
          docker_registry_image_tag: "latest",
          ports_exposes: "80",
          instant_deploy: false,
        })
      ).uuid;
    await coolify("PATCH", `/applications/${uuid}`, {
      domains: PUBLIC_URLS[app.name] ?? "",
      custom_network_aliases: app.name,
    });
    await coolify("PATCH", `/applications/${uuid}/envs/bulk`, {
      data: Object.entries(env).map(([key, value]) => ({
        key,
        value,
        is_preview: false,
      })),
    });
    for (const variable of stale) {
      await coolify("DELETE", `/applications/${uuid}/envs/${variable.uuid}`);
    }
  }

  console.log(
    [
      app.name,
      app.uuid ?? "(new)",
      `set=${Object.keys(env).length}`,
      `changed=${changed.join(",") || "-"}`,
      `unset=${unset.join(",") || "-"}`,
      `removed=${[...new Set(stale.map((variable) => variable.key))].join(",") || "-"}`,
    ].join(" "),
  );
}

console.log(
  dryRun
    ? "Dry run: nothing was changed."
    : "Synced. Redeploy an app in Coolify for its new env to take effect.",
);
