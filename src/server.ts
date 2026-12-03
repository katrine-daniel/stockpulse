import { loadConfig } from "./config.ts";
import { openDb } from "./db.ts";
import { seedIfEmpty } from "./seed.ts";
import { buildApp } from "./app.ts";

const config = loadConfig();
const db = openDb(config.dbPath);
if (config.seedOnStart) {
  const seeded = seedIfEmpty(db);
  if (seeded) console.log(`Empty database: seeded ${seeded.stores} stores and ${seeded.products} products of sample demo data.`);
}

const app = buildApp(db, { logger: { level: config.logLevel }, corsOrigins: config.corsOrigins, holdMinutes: config.holdMinutes });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
}

await app.listen({ port: config.port, host: config.host });
