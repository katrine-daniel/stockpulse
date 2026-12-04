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
}

function list(v: string | undefined, fallback: string[]) {
  return v ? v.split(",").map((s) => s.trim()).filter(Boolean) : fallback;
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
  };
}
