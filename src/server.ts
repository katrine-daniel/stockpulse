import { openDb } from "./db.ts";
import { seed } from "./seed.ts";
import { buildApp } from "./app.ts";

const db = openDb();
// First run on an empty database: load the dummy data automatically.
const { n } = db.prepare("SELECT COUNT(*) AS n FROM stores").get() as { n: number };
if (n === 0) seed(db);

const app = buildApp(db, { logger: process.env.LOG !== "off", demo: process.env.DEMO !== "off" });
const port = Number(process.env.PORT ?? 4000);
await app.listen({ port, host: "0.0.0.0" });
