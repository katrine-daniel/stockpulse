import { openDb, tx, type DB } from "./db.ts";

// Dummy data: 8 dark stores around Bengaluru and 15 everyday products.
// A fixed-seed random generator keeps the stock numbers the same on every run.
const STORES = [
  { name: "Koramangala 5th Block", lat: 12.9352, lng: 77.6245 },
  { name: "Indiranagar 100ft Rd", lat: 12.9719, lng: 77.6412 },
  { name: "HSR Layout Sector 2", lat: 12.9116, lng: 77.6474 },
  { name: "Whitefield ITPL", lat: 12.9698, lng: 77.7500 },
  { name: "Jayanagar 4th Block", lat: 12.9299, lng: 77.5826 },
  { name: "Malleshwaram 8th Cross", lat: 13.0031, lng: 77.5643 },
  { name: "Electronic City Ph 1", lat: 12.8452, lng: 77.6602 },
  { name: "Hebbal Ring Rd", lat: 13.0358, lng: 77.5970 },
];

const PRODUCTS = [
  { sku: "FRU-BAN-6", name: "Bananas (6 pc)", category: "fruits", price: 4900 },
  { sku: "VEG-TOM-500", name: "Tomatoes (500 g)", category: "vegetables", price: 3200 },
  { sku: "VEG-ONI-1K", name: "Onions (1 kg)", category: "vegetables", price: 4500 },
  { sku: "VEG-SPN-250", name: "Spinach (250 g)", category: "vegetables", price: 2500 },
  { sku: "FRU-APL-4", name: "Shimla Apples (4 pc)", category: "fruits", price: 12900 },
  { sku: "DAI-MLK-1L", name: "Toned Milk (1 L)", category: "dairy", price: 6800 },
  { sku: "DAI-CRD-400", name: "Curd (400 g)", category: "dairy", price: 4000 },
  { sku: "DAI-PNR-200", name: "Paneer (200 g)", category: "dairy", price: 9000 },
  { sku: "EGG-12", name: "Eggs (12 pc)", category: "eggs", price: 8400 },
  { sku: "BAK-BRD-400", name: "Whole Wheat Bread (400 g)", category: "bakery", price: 5500 },
  { sku: "STA-ATA-5K", name: "Atta (5 kg)", category: "staples", price: 27500 },
  { sku: "STA-RIC-1K", name: "Sona Masoori Rice (1 kg)", category: "staples", price: 7900 },
  { sku: "SNK-CHP-52", name: "Potato Chips (52 g)", category: "snacks", price: 2000 },
  { sku: "BEV-COF-100", name: "Filter Coffee Powder (100 g)", category: "beverages", price: 14500 },
  { sku: "HOM-DSH-500", name: "Dishwash Liquid (500 ml)", category: "home", price: 11500 },
];

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 2 ** 32;
    return seed / 2 ** 32;
  };
}

export function seed(db: DB) {
  const rand = rng(42);
  tx(db, () => {
    for (const t of ["idempotency_keys", "order_items", "orders", "inventory", "products", "stores"]) {
      db.exec(`DELETE FROM ${t}`);
    }
    const insStore = db.prepare("INSERT INTO stores (id, name, city, lat, lng) VALUES (?, ?, 'Bengaluru', ?, ?)");
    STORES.forEach((s, i) => insStore.run(i + 1, s.name, s.lat, s.lng));

    const insProd = db.prepare("INSERT INTO products (id, sku, name, category, price_paise) VALUES (?, ?, ?, ?, ?)");
    PRODUCTS.forEach((p, i) => insProd.run(i + 1, p.sku, p.name, p.category, p.price));

    const insInv = db.prepare("INSERT INTO inventory (store_id, product_id, qty) VALUES (?, ?, ?)");
    for (let s = 1; s <= STORES.length; s++) {
      for (let p = 1; p <= PRODUCTS.length; p++) {
        // About 1 in 6 items is out of stock, like a real store at peak hour.
        const qty = rand() < 0.17 ? 0 : Math.floor(rand() * 60) + 1;
        insInv.run(s, p, qty);
      }
    }
  });
  return { stores: STORES.length, products: PRODUCTS.length };
}

if (import.meta.main) {
  const db = openDb();
  const counts = seed(db);
  console.log(`Seeded ${counts.stores} stores x ${counts.products} products into ${process.env.DB_PATH ?? "data/stockpulse.db"}`);
}
