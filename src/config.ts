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
}

function list(v: string | undefined, fallback: string[]) {
  return v ? v.split(",").map((s) => s.trim()).filter(Boolean) : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`PORT must be a port number, got "${env.PORT}"`);
  const holdMinutes = Number(env.HOLD_MINUTES ?? 120);
  if (!Number.isFinite(holdMinutes) || holdMinutes < 1) throw new Error(`HOLD_MINUTES must be a positive number, got "${env.HOLD_MINUTES}"`);
  return {
    port,
    host: env.HOST ?? "0.0.0.0",
    dbPath: env.DB_PATH ?? "data/stockpulse.db",
    corsOrigins: list(env.CORS_ORIGINS, ["http://localhost:5173", "http://127.0.0.1:5173", "https://katrine-daniel.github.io"]),
    holdMinutes,
    logLevel: env.LOG_LEVEL ?? "info",
    seedOnStart: env.SEED_ON_START !== "false",
  };
}
