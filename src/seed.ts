/**
 * Demo data for the database. It comes from the same shared modules the frontend uses
 * (web/src/data), so the API and the offline demo show the same stores and products.
 *
 *   npm run db:setup   create the schema and seed only if the database is empty
 *   npm run db:seed    wipe and re-seed (all demo data is replaced)
 *
 * Both also create the demo sign-in accounts (password from DEMO_PASSWORD).
 */
import { openDb, tx, type DB } from "./db.ts";
import { loadConfig } from "./config.ts";
import { seedDemoUsers } from "./auth.ts";
import { PRODUCTS } from "../web/src/data/products.ts";
import { STORES } from "../web/src/data/stores.ts";
import { freshData } from "../web/src/state/logic.ts";

const TABLES = ["users", "notifications", "movements", "idempotency_keys", "reservation_items", "reservations", "inventory", "products", "stores", "meta"];

export function isSeeded(db: DB) {
  return ((db.prepare("SELECT COUNT(*) AS n FROM stores").get() as { n: number }).n ?? 0) > 0;
}

export function seed(db: DB, now = Date.now()) {
  const demo = freshData(now);
  tx(db, () => {
    for (const t of TABLES) db.exec(`DELETE FROM ${t}`);

    const insStore = db.prepare("INSERT INTO stores (id, name, area, address, lat, lng, hours, is_sample) VALUES (?, ?, ?, ?, ?, ?, ?, 1)");
    for (const s of STORES) insStore.run(s.id, s.name, s.area, s.address, s.lat, s.lng, s.hours);

    const insProduct = db.prepare(`INSERT INTO products (id, sku, name, brand, category, unit, price, mrp, description, icon, rating, reviews, reorder_level)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const p of PRODUCTS) insProduct.run(p.id, p.sku, p.name, p.brand, p.category, p.unit, p.price, p.mrp, p.description, p.icon, p.rating, p.reviews, p.reorderLevel);

    const insInv = db.prepare("INSERT INTO inventory (store_id, product_id, qty, version, updated_at) VALUES (?, ?, ?, 0, ?)");
    for (const s of STORES) for (const p of PRODUCTS) {
      const k = `${s.id}:${p.id}`;
      insInv.run(s.id, p.id, demo.inventory[k] ?? 0, demo.updatedAt[k] ?? new Date(now).toISOString());
    }

    const insRes = db.prepare(`INSERT INTO reservations (id, pickup_code, store_id, customer, client_id, channel, status, pickup_slot, created_at, expires_at, updated_at, is_sample)
      VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 1)`);
    const insItem = db.prepare("INSERT INTO reservation_items (reservation_id, product_id, qty, price) VALUES (?, ?, ?, ?)");
    for (const o of demo.orders) {
      insRes.run(o.id, o.pickupCode, o.storeId, o.customer, o.channel, o.status, o.pickupSlot ?? null, o.createdAt, o.expiresAt ?? null, o.createdAt);
      for (const l of o.items) insItem.run(o.id, l.productId, l.qty, l.price);
    }

    const insMove = db.prepare("INSERT INTO movements (at, store_id, product_id, type, delta, qty_after, note) VALUES (?, ?, ?, ?, ?, ?, ?)");
    for (const m of [...demo.movements].reverse()) insMove.run(m.at, m.storeId, m.productId, m.type, m.delta, m.qtyAfter, m.note ?? null);

    db.prepare("INSERT INTO meta (key, value) VALUES ('seeded_at', ?), ('data', 'sample')").run(new Date(now).toISOString());
  });
  return { stores: STORES.length, products: PRODUCTS.length, reservations: demo.orders.length, movements: demo.movements.length };
}

/** Seeds only when the database has no stores yet (first start). */
export function seedIfEmpty(db: DB, now = Date.now()) {
  return isSeeded(db) ? null : seed(db, now);
}

if (import.meta.main) {
  const config = loadConfig();
  const db = openDb(config.dbPath);
  const onlyIfEmpty = process.argv.includes("--if-empty");
  const result = onlyIfEmpty ? seedIfEmpty(db) : seed(db);
  const users = seedDemoUsers(db, config.demoPassword);
  console.log(
    result
      ? `Seeded ${config.dbPath}: ${result.stores} stores, ${result.products} products, ${result.reservations} reservations, ${result.movements} stock movements (sample demo data).`
      : `${config.dbPath} already has data; nothing to seed. Run "npm run db:seed" to reset it.`,
  );
  console.log(`Demo accounts: ${users.accounts} (${users.created} created). Demo only: see README for the sign-in details.`);
  db.close();
}
