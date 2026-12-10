import { loadConfig, type Config } from "./config.ts";
import { openDatabase, type Database } from "./db/index.ts";
import { seedIfEmpty } from "./seed.ts";
import { buildApp } from "./app.ts";
import { seedDemoUsers } from "./auth.ts";
import { randomBytes } from "node:crypto";

let config: Config;
try {
  config = loadConfig();
} catch (e) {
  // Fail fast with a readable message (no stack trace) when an environment variable is invalid.
  console.error(`Invalid configuration: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

let db: Database;
try {
  db = await openDatabase(config);
} catch (e) {
  // The message names what failed (e.g. host not found, password rejected) but never the URL itself.
  console.error(`Could not open the database: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
console.log(db.kind === "postgres" ? "Database: PostgreSQL (DATABASE_URL)." : `Database: SQLite at ${config.dbPath}.`);

if (config.seedOnStart) {
  const seeded = await seedIfEmpty(db);
  if (seeded) console.log(`Empty database: seeded ${seeded.stores} stores and ${seeded.products} products of sample demo data.`);
  const users = await seedDemoUsers(db, config.demoPassword);
  if (users.created || users.updated) console.log(`Demo sign-in accounts: ${users.created} created, ${users.updated} updated (demo only).`);
}

let authSecret = config.authSecret;
if (!authSecret) {
  authSecret = randomBytes(32).toString("hex");
  console.warn("AUTH_SECRET is not set: using a random secret for this process. Sign-ins end when the server restarts. Set AUTH_SECRET in production.");
}

const app = buildApp(db, { logger: { level: config.logLevel }, corsOrigins: config.corsOrigins, holdMinutes: config.holdMinutes, auth: { secret: authSecret, ttlMinutes: config.tokenTtlMinutes }, rateLimit: config.rateLimit, trustProxy: config.trustProxy });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.close();
    process.exit(0);
  });
}

await app.listen({ port: config.port, host: config.host });
