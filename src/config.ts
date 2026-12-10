/**
 * Server settings, all from environment variables with local-friendly defaults. See .env.example.
 * Invalid values throw at start-up with a message naming the variable, so a bad deploy fails fast
 * instead of running with a surprising setting.
 */
export interface Config {
  port: number;
  host: string;
  dbPath: string;
  /** PostgreSQL connection URL. When set, it is used instead of the SQLite file at dbPath. Secret: never logged. */
  databaseUrl: string | null;
  corsOrigins: string[];
  holdMinutes: number;
  logLevel: string;
  /** Seed demo data when the database is empty (first start). */
  seedOnStart: boolean;
  /** HMAC secret for sign-in tokens. Null: a random one is made per process (tokens end at restart). */
  authSecret: string | null;
  /** How long a sign-in token is valid. */
  tokenTtlMinutes: number;
  /** Password of the demo accounts (public demo credentials, not a secret). */
  demoPassword: string;
  /** Requests per client IP: all routes per minute, reservation/alert writes per minute, logins per 10 minutes. 0 = off. */
  rateLimit: { global: number; writes: number; login: number };
  /** Fastify trustProxy: true behind a hosting proxy (Render), or a comma-separated list of proxy addresses. */
  trustProxy: boolean | string;
}

function list(v: string | undefined, fallback: string[]) {
  return v ? v.split(",").map((s) => s.trim()).filter(Boolean) : fallback;
}

function count(env: NodeJS.ProcessEnv, name: string, fallback: number) {
  const raw = env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100_000) throw new Error(`${name} must be a whole number from 0 to 100000 (0 turns it off), got "${raw}"`);
  return n;
}

const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"];

/** CORS entries must be bare origins (scheme + host + optional port), exactly as browsers send them. */
function origins(raw: string | undefined, fallback: string[]) {
  const out = list(raw, fallback);
  for (const o of out) {
    let url: URL | null = null;
    try {
      url = new URL(o);
    } catch { /* reported below */ }
    if (!url || !["http:", "https:"].includes(url.protocol) || url.origin !== o) {
      throw new Error(`CORS_ORIGINS entries must be origins like https://example.com (no path or trailing slash), got "${o}"`);
    }
  }
  return out;
}

function flag(env: NodeJS.ProcessEnv, name: string, fallback: boolean) {
  const v = env[name]?.trim().toLowerCase() ?? "";
  if (v === "") return fallback;
  if (v === "true") return true;
  if (v === "false") return false;
  throw new Error(`${name} must be "true" or "false", got "${env[name]}"`);
}

function nonEmpty(env: NodeJS.ProcessEnv, name: string, fallback: string) {
  const v = env[name];
  if (v === undefined) return fallback;
  if (v.trim() === "") throw new Error(`${name} must not be empty (remove it to use the default "${fallback}")`);
  return v.trim();
}

/** DATABASE_URL: empty means SQLite. The value contains a password, so errors never repeat it. */
function databaseUrl(raw: string | undefined): string | null {
  const v = raw?.trim() ?? "";
  if (v === "") return null;
  let url: URL | null = null;
  try {
    url = new URL(v);
  } catch { /* reported below */ }
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol) || !url.hostname) {
    throw new Error("DATABASE_URL must be a PostgreSQL connection URL like postgresql://user:password@host/dbname?sslmode=require (or empty for SQLite)");
  }
  return v;
}

function trustProxy(raw: string | undefined): boolean | string {
  const v = raw?.trim() ?? "";
  if (v === "" || v === "false") return false;
  if (v === "true") return true;
  return v; // proxy IPs or CIDR ranges, comma-separated
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT?.trim() || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT must be a port number, got "${env.PORT}"`);
  const holdMinutes = Number(env.HOLD_MINUTES ?? 120);
  if (!Number.isFinite(holdMinutes) || holdMinutes < 1) throw new Error(`HOLD_MINUTES must be a positive number, got "${env.HOLD_MINUTES}"`);
  const tokenTtlMinutes = Number(env.TOKEN_TTL_MINUTES ?? 120);
  if (!Number.isFinite(tokenTtlMinutes) || tokenTtlMinutes < 1 || tokenTtlMinutes > 7 * 24 * 60) throw new Error(`TOKEN_TTL_MINUTES must be from 1 to 10080, got "${env.TOKEN_TTL_MINUTES}"`);
  const authSecret = env.AUTH_SECRET?.trim() || null;
  if (authSecret && authSecret.length < 32) throw new Error("AUTH_SECRET must be at least 32 characters (e.g. openssl rand -hex 32).");
  const demoPassword = env.DEMO_PASSWORD ?? "stockpulse-demo";
  if (demoPassword.length < 8) throw new Error("DEMO_PASSWORD must be at least 8 characters.");
  const logLevel = env.LOG_LEVEL?.trim() || "info";
  if (!LOG_LEVELS.includes(logLevel)) throw new Error(`LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}, got "${env.LOG_LEVEL}"`);
  return {
    port,
    host: nonEmpty(env, "HOST", "0.0.0.0"),
    dbPath: nonEmpty(env, "DB_PATH", "data/stockpulse.db"),
    databaseUrl: databaseUrl(env.DATABASE_URL),
    corsOrigins: origins(env.CORS_ORIGINS, ["http://localhost:5173", "http://127.0.0.1:5173", "https://katrine-daniel.github.io"]),
    holdMinutes,
    logLevel,
    seedOnStart: flag(env, "SEED_ON_START", true),
    authSecret,
    tokenTtlMinutes,
    demoPassword,
    rateLimit: { global: count(env, "RATE_LIMIT_GLOBAL", 300), writes: count(env, "RATE_LIMIT_WRITES", 20), login: count(env, "RATE_LIMIT_LOGIN", 10) },
    trustProxy: trustProxy(env.TRUST_PROXY),
  };
}
