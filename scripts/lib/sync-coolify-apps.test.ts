import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  COOLIFY_APPS,
  buildAppEnv,
  formatProdEnvLine,
  generateSecret,
  missingGeneratedSecrets,
  parseProdEnv,
  readSchemaKeys,
  appendProdEnvLines,
  changedEnvKeys,
  secretsSetOnlyInCoolify,
  staleEnvVariables,
} from "./sync-coolify-apps.mjs";

const repoRoot = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

describe("COOLIFY_APPS", () => {
  it("points every app at schema files that exist", () => {
    // Act
    const missing = Object.values(COOLIFY_APPS)
      .flat()
      .filter((file) => !existsSync(path.join(repoRoot, file)));

    // Assert
    expect(missing).toEqual([]);
  });
});

describe("readSchemaKeys", () => {
  it("reads server and client keys but not runtimeEnv", () => {
    // Setup
    const source = `export const env = createEnv({
  server: {
    DATABASE_URL: z.string().min(1),
    PORT: z.coerce.number().default(80),
  },
  client: {
    NEXT_PUBLIC_EMAIL: z.string(),
  },
  runtimeEnv: {
    RUNTIME_ONLY: process.env.RUNTIME_ONLY,
  },
});`;

    // Act
    const keys = readSchemaKeys(source);

    // Assert
    expect(keys).toEqual(["DATABASE_URL", "PORT", "NEXT_PUBLIC_EMAIL"]);
  });
});

describe("parseProdEnv", () => {
  it("round-trips quoted values and skips comments and malformed lines", () => {
    // Setup
    const text = [
      "# comment",
      formatProdEnvLine("QUOTED", "it's=a value"),
      "PLAIN=abc",
      "  # indented comment=1",
      "WINDOWS=crlf\r",
      "no separator",
      "=no key",
      "",
    ].join("\n");

    // Act
    const values = parseProdEnv(text);

    // Assert
    expect(values).toEqual({
      QUOTED: "it's=a value",
      PLAIN: "abc",
      WINDOWS: "crlf",
    });
  });
});

describe("missingGeneratedSecrets", () => {
  it("lists only the generated secrets that are empty or absent", () => {
    // Act
    const missing = missingGeneratedSecrets({
      HERMES_INTERNAL_API_KEY: "set",
      AGENT_AUTH_JWT_SECRET: "",
      HERMES_MCP_API_KEY_PEPPER: "set",
      UNSUBSCRIBE_SECRET: "set",
    });

    // Assert
    expect(missing).toEqual([
      "AGENT_AUTH_JWT_SECRET",
      "REGISTRATION_CONFIRM_SECRET",
    ]);
  });
});

describe("generateSecret", () => {
  it("returns a different 64-character value each time", () => {
    // Act
    const first = generateSecret();
    const second = generateSecret();

    // Assert
    expect(first).toHaveLength(64);
    expect(first).not.toBe(second);
  });
});

describe("buildAppEnv", () => {
  it("fills fixed values, the app's own URL and secrets, and reports gaps", () => {
    // Act
    const { env, unset } = buildAppEnv(
      "agent-delivery",
      ["PORT", "AGENT_PUBLIC_URL", "UNSUBSCRIBE_SECRET", "OPTIONAL_KEY"],
      { UNSUBSCRIBE_SECRET: "secret-value", UNUSED_SECRET: "not-for-this-app" },
    );

    // Assert
    expect(env).toEqual({
      PORT: "80",
      AGENT_PUBLIC_URL: "http://agent-delivery:80",
      UNSUBSCRIBE_SECRET: "secret-value",
    });
    expect(unset).toEqual(["OPTIONAL_KEY"]);
  });

  it("lets prod.env override a fixed value", () => {
    // Act
    const { env } = buildAppEnv("app-hermes", ["NODE_ENV"], {
      NODE_ENV: "staging",
    });

    // Assert
    expect(env).toEqual({ NODE_ENV: "staging" });
  });
});

describe("staleEnvVariables", () => {
  it("returns variables the schema dropped but keeps Coolify's own", () => {
    // Setup
    const current = [
      { key: "PORT", uuid: "a", is_coolify: false },
      { key: "TEMP_ADMIN_USERNAME", uuid: "b", is_coolify: false },
      { key: "TEMP_ADMIN_USERNAME", uuid: "c", is_coolify: false },
      { key: "COOLIFY_FQDN", uuid: "d", is_coolify: true },
    ];

    // Act
    const stale = staleEnvVariables(current, ["PORT"]);

    // Assert
    expect(stale.map((variable) => variable.uuid)).toEqual(["b", "c"]);
  });
});

describe("staleEnvVariables with unset keys", () => {
  it("keeps a schema key that has no value in prod.env", () => {
    // Setup
    const current = [{ key: "MANUAL_KEY", uuid: "a", is_coolify: false }];

    // Act
    const stale = staleEnvVariables(current, ["MANUAL_KEY"]);

    // Assert
    expect(stale).toEqual([]);
  });
});

describe("changedEnvKeys", () => {
  it("lists new and different keys, ignoring preview copies", () => {
    // Setup
    const current = [
      { key: "SAME", value: "1", is_preview: false },
      { key: "DIFFERENT", value: "old", is_preview: false },
      { key: "DIFFERENT", value: "new", is_preview: true },
    ];

    // Act
    const changed = changedEnvKeys(current, {
      SAME: "1",
      DIFFERENT: "new",
      ADDED: "x",
    });

    // Assert
    expect(changed).toEqual(["DIFFERENT", "ADDED"]);
  });
});

describe("secretsSetOnlyInCoolify", () => {
  it("names missing secrets that already have a value in Coolify", () => {
    // Act
    const found = secretsSetOnlyInCoolify(
      [
        "AGENT_AUTH_JWT_SECRET",
        "UNSUBSCRIBE_SECRET",
        "HERMES_INTERNAL_API_KEY",
      ],
      [
        { key: "AGENT_AUTH_JWT_SECRET", value: "kept" },
        { key: "UNSUBSCRIBE_SECRET", value: "" },
      ],
    );

    // Assert
    expect(found).toEqual(["AGENT_AUTH_JWT_SECRET"]);
  });
});

describe("appendProdEnvLines", () => {
  it("starts on a new line when the file lacks a trailing newline", () => {
    // Act
    const appended = appendProdEnvLines("LAST='x'", ["NEW='y'"]);

    // Assert
    expect(appended).toBe("\nNEW='y'\n");
  });

  it("adds no blank line when the file ends with a newline", () => {
    // Act
    const appended = appendProdEnvLines("LAST='x'\n", ["A='1'", "B='2'"]);

    // Assert
    expect(appended).toBe("A='1'\nB='2'\n");
  });
});
