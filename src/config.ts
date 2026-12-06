/** Server settings, all from environment variables with local-friendly defaults. See .env.example. */
export interface Config {
  port: number;
  host: string;
  dbPath: string;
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

function trustProxy(raw: string | undefined): boolean | string {
  const v = raw?.trim() ?? "";
  if (v === "" || v === "false") return false;
  if (v === "true") return true;
  return v; // proxy IPs or CIDR ranges, comma-separated
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT must be a port number, got "${env.PORT}"`);
  const holdMinutes = Number(env.HOLD_MINUTES ?? 120);
  if (!Number.isFinite(holdMinutes) || holdMinutes < 1) throw new Error(`HOLD_MINUTES must be a positive number, got "${env.HOLD_MINUTES}"`);
  const tokenTtlMinutes = Number(env.TOKEN_TTL_MINUTES ?? 120);
  if (!Number.isFinite(tokenTtlMinutes) || tokenTtlMinutes < 1 || tokenTtlMinutes > 7 * 24 * 60) throw new Error(`TOKEN_TTL_MINUTES must be from 1 to 10080, got "${env.TOKEN_TTL_MINUTES}"`);
  const authSecret = env.AUTH_SECRET?.trim() || null;
  if (authSecret && authSecret.length < 32) throw new Error("AUTH_SECRET must be at least 32 characters (e.g. openssl rand -hex 32).");
  const demoPassword = env.DEMO_PASSWORD ?? "stockpulse-demo";
  if (demoPassword.length < 8) throw new Error("DEMO_PASSWORD must be at least 8 characters.");
  return {
    port,
    host: env.HOST ?? "0.0.0.0",
    dbPath: env.DB_PATH ?? "data/stockpulse.db",
    corsOrigins: list(env.CORS_ORIGINS, ["http://localhost:5173", "http://127.0.0.1:5173", "https://katrine-daniel.github.io"]),
    holdMinutes,
    logLevel: env.LOG_LEVEL ?? "info",
    seedOnStart: env.SEED_ON_START !== "false",
    authSecret,
    tokenTtlMinutes,
    demoPassword,
    rateLimit: { global: count(env, "RATE_LIMIT_GLOBAL", 300), writes: count(env, "RATE_LIMIT_WRITES", 20), login: count(env, "RATE_LIMIT_LOGIN", 10) },
    trustProxy: trustProxy(env.TRUST_PROXY),
  };
}
