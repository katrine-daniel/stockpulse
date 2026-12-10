/**
 * Demo data for the database. It comes from the same shared modules the frontend uses
 * (web/src/data), so the API and the offline demo show the same stores and products.
 *
 *   npm run db:setup   create the schema and seed only if the database is empty
 *   npm run db:seed    wipe and re-seed (all demo data is replaced)
 *
 * They use PostgreSQL when DATABASE_URL is set, otherwise the SQLite file at DB_PATH.
 *
 * Both also create the demo sign-in accounts (password from DEMO_PASSWORD).
 */
import { openDatabase, type Database, type Param } from "./db/index.ts";
import { loadConfig } from "./config.ts";
import { seedDemoUsers } from "./auth.ts";
import { PRODUCTS } from "../web/src/data/products.ts";
import { STORES } from "../web/src/data/stores.ts";
import { freshData } from "../web/src/state/logic.ts";

const TABLES = ["users", "notifications", "movements", "idempotency_keys", "reservation_items", "reservations", "inventory", "products", "stores", "meta"];

export async function isSeeded(db: Database) {
  return ((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM stores"))?.n ?? 0) > 0;
}

/** Multi-row INSERTs in chunks: a few round trips instead of one per row (matters for a remote PostgreSQL). */
async function insertMany(db: Database, table: string, columns: string[], rows: Param[][]) {
  const perChunk = Math.max(1, Math.floor(500 / columns.length));
  const tuple = `(${columns.map(() => "?").join(", ")})`;
  for (let i = 0; i < rows.length; i += perChunk) {
    const chunk = rows.slice(i, i + perChunk);
    await db.run(`INSERT INTO ${table} (${columns.join(", ")}) VALUES ${chunk.map(() => tuple).join(", ")}`, ...chunk.flat());
  }
}

/** Replaces all data with the sample demo data, in one transaction. */
export async function seed(db: Database, now = Date.now()) {
  const demo = freshData(now);
  await db.transaction(async () => {
    for (const t of TABLES) await db.exec(`DELETE FROM ${t}`);

    await insertMany(db, "stores", ["id", "name", "area", "address", "lat", "lng", "hours", "is_sample"],
      STORES.map((s) => [s.id, s.name, s.area, s.address, s.lat, s.lng, s.hours, 1]));

    await insertMany(db, "products", ["id", "sku", "name", "brand", "category", "unit", "price", "mrp", "description", "icon", "rating", "reviews", "reorder_level"],
      PRODUCTS.map((p) => [p.id, p.sku, p.name, p.brand, p.category, p.unit, p.price, p.mrp, p.description, p.icon, p.rating, p.reviews, p.reorderLevel]));

    await insertMany(db, "inventory", ["store_id", "product_id", "qty", "version", "updated_at"],
      STORES.flatMap((s) => PRODUCTS.map((p) => {
        const k = `${s.id}:${p.id}`;
        return [s.id, p.id, demo.inventory[k] ?? 0, 0, demo.updatedAt[k] ?? new Date(now).toISOString()];
      })));

    await insertMany(db, "reservations", ["id", "pickup_code", "store_id", "customer", "client_id", "channel", "status", "pickup_slot", "created_at", "expires_at", "updated_at", "is_sample"],
      demo.orders.map((o) => [o.id, o.pickupCode, o.storeId, o.customer, null, o.channel, o.status, o.pickupSlot ?? null, o.createdAt, o.expiresAt ?? null, o.createdAt, 1]));
    await insertMany(db, "reservation_items", ["reservation_id", "product_id", "qty", "price"],
      demo.orders.flatMap((o) => o.items.map((l) => [o.id, l.productId, l.qty, l.price])));

    // Oldest first, so ids grow with time as they would in real use.
    await insertMany(db, "movements", ["at", "store_id", "product_id", "type", "delta", "qty_after", "note"],
      [...demo.movements].reverse().map((m) => [m.at, m.storeId, m.productId, m.type, m.delta, m.qtyAfter, m.note ?? null]));

    await db.run("INSERT INTO meta (key, value) VALUES ('seeded_at', ?), ('data', 'sample')", new Date(now).toISOString());
  });
  return { stores: STORES.length, products: PRODUCTS.length, reservations: demo.orders.length, movements: demo.movements.length };
}

/** Seeds only when the database has no stores yet (first start). */
export async function seedIfEmpty(db: Database, now = Date.now()) {
  return (await isSeeded(db)) ? null : seed(db, now);
}

if (import.meta.main) {
  const config = loadConfig();
  const db = await openDatabase(config);
  const where = db.kind === "postgres" ? "the PostgreSQL database (DATABASE_URL)" : config.dbPath;
  const onlyIfEmpty = process.argv.includes("--if-empty");
  const result = onlyIfEmpty ? await seedIfEmpty(db) : await seed(db);
  const users = await seedDemoUsers(db, config.demoPassword);
  console.log(
    result
      ? `Seeded ${where}: ${result.stores} stores, ${result.products} products, ${result.reservations} reservations, ${result.movements} stock movements (sample demo data).`
      : `${where} already has data; nothing to seed. Run "npm run db:seed" to reset it.`,
  );
  console.log(`Demo accounts: ${users.accounts} (${users.created} created). Demo only: see README for the sign-in details.`);
  await db.close();
}
