// Environment configuration: the server and the web build reject invalid values up front.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../src/config.ts";
import { checkWebEnv } from "../scripts/web-env.ts";

describe("server configuration", () => {
  test("defaults work with no environment at all", () => {
    const c = loadConfig({});
    assert.equal(c.port, 3000);
    assert.equal(c.host, "0.0.0.0");
    assert.equal(c.dbPath, "data/stockpulse.db");
    assert.equal(c.logLevel, "info");
    assert.equal(c.seedOnStart, true);
    assert.deepEqual(c.corsOrigins, ["http://localhost:5173", "http://127.0.0.1:5173", "https://katrine-daniel.github.io"]);
  });

  test("valid values are read and trimmed", () => {
    const c = loadConfig({ PORT: " 3100 ", LOG_LEVEL: "debug", SEED_ON_START: "FALSE", CORS_ORIGINS: "https://a.example, http://localhost:4173" });
    assert.equal(c.port, 3100);
    assert.equal(c.logLevel, "debug");
    assert.equal(c.seedOnStart, false);
    assert.deepEqual(c.corsOrigins, ["https://a.example", "http://localhost:4173"]);
  });

  test("invalid values throw a message naming the variable", () => {
    const bad: [Record<string, string>, RegExp][] = [
      [{ PORT: "abc" }, /PORT/],
      [{ PORT: "70000" }, /PORT/],
      [{ HOLD_MINUTES: "0" }, /HOLD_MINUTES/],
      [{ LOG_LEVEL: "verbose" }, /LOG_LEVEL/],
      [{ SEED_ON_START: "yes" }, /SEED_ON_START/],
      [{ HOST: "  " }, /HOST/],
      [{ DB_PATH: "" }, /DB_PATH/],
      [{ CORS_ORIGINS: "katrine-daniel.github.io" }, /CORS_ORIGINS/],
      [{ CORS_ORIGINS: "https://katrine-daniel.github.io/stockpulse" }, /CORS_ORIGINS/],
      [{ CORS_ORIGINS: "https://example.com/" }, /CORS_ORIGINS/],
      [{ CORS_ORIGINS: "ftp://example.com" }, /CORS_ORIGINS/],
      [{ AUTH_SECRET: "too-short" }, /AUTH_SECRET/],
      [{ TOKEN_TTL_MINUTES: "0" }, /TOKEN_TTL_MINUTES/],
      [{ DEMO_PASSWORD: "short" }, /DEMO_PASSWORD/],
      [{ RATE_LIMIT_WRITES: "1.5" }, /RATE_LIMIT_WRITES/],
    ];
    for (const [env, message] of bad) assert.throws(() => loadConfig(env), message, JSON.stringify(env));
  });

  test("DATABASE_URL selects PostgreSQL; empty means SQLite; a bad value is refused without repeating it", () => {
    assert.equal(loadConfig({}).databaseUrl, null);
    assert.equal(loadConfig({ DATABASE_URL: "  " }).databaseUrl, null);
    const url = "postgresql://app:s3cret-pass@ep-example-123.eu-central-1.aws.neon.tech/stockpulse?sslmode=require";
    assert.equal(loadConfig({ DATABASE_URL: ` ${url} ` }).databaseUrl, url);
    assert.equal(loadConfig({ DATABASE_URL: "postgres://localhost/stockpulse" }).databaseUrl, "postgres://localhost/stockpulse");
    for (const bad of ["mysql://app:s3cret-pass@db.example.com/x", "s3cret-pass", "postgresql:///no-host"]) {
      assert.throws(() => loadConfig({ DATABASE_URL: bad }), (e: Error) => /DATABASE_URL must be a PostgreSQL connection URL/.test(e.message) && !e.message.includes("s3cret") && !e.message.includes("no-host"), bad);
    }
  });

  test("the server exits at once with a readable message when a value is invalid", () => {
    const server = fileURLToPath(new URL("../src/server.ts", import.meta.url));
    const run = spawnSync(process.execPath, [server], { env: { ...process.env, LOG_LEVEL: "loud", PORT: "3199" }, encoding: "utf8", timeout: 15_000 });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Invalid configuration: LOG_LEVEL must be one of/);
    assert.doesNotMatch(run.stderr, /at loadConfig|\.ts:\d+/); // no stack trace
  });
});

describe("web build configuration", () => {
  const prod = { production: true };

  test("an empty API URL builds the offline demo", () => {
    assert.deepEqual(checkWebEnv({}, prod), { apiUrl: "", base: "/stockpulse/" });
    assert.equal(checkWebEnv({ VITE_API_URL: "  " }, prod).apiUrl, "");
  });

  test("production builds need an https API URL (trailing slashes removed)", () => {
    assert.equal(checkWebEnv({ VITE_API_URL: "https://stockpulse-api.onrender.com/" }, prod).apiUrl, "https://stockpulse-api.onrender.com");
    assert.throws(() => checkWebEnv({ VITE_API_URL: "http://stockpulse-api.onrender.com" }, prod), /https in production/);
    // http is fine in development, and for previewing a local API.
    assert.equal(checkWebEnv({ VITE_API_URL: "http://192.168.1.5:3100" }, { production: false }).apiUrl, "http://192.168.1.5:3100");
    assert.equal(checkWebEnv({ VITE_API_URL: "http://localhost:3100" }, prod).apiUrl, "http://localhost:3100");
  });

  test("malformed API URLs and base paths fail the build", () => {
    for (const url of ["stockpulse-api.onrender.com", "ftp://example.com", "https://example.com/?debug=1", "https://user:pw@example.com"]) {
      assert.throws(() => checkWebEnv({ VITE_API_URL: url }, prod), /VITE_API_URL/, url);
    }
    assert.equal(checkWebEnv({ VITE_BASE: "/" }, prod).base, "/");
    for (const base of ["stockpulse/", "/stockpulse", ""]) assert.throws(() => checkWebEnv({ VITE_BASE: base }, prod), /VITE_BASE/, base);
  });
});
