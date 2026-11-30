import { createHash } from "node:crypto";
import { tx, type DB } from "./db.ts";

export type OrderItem = { productId: number; qty: number };
export type OrderRequest = { storeId: number; items: OrderItem[] };
export type OrderResult = { status: number; body: unknown };

class OutOfStock extends Error {
  productId: number;
  requested: number;
  available: number;
  constructor(productId: number, requested: number, available: number) {
    super("out of stock");
    this.productId = productId;
    this.requested = requested;
    this.available = available;
  }
}

/**
 * Places an order without ever overselling.
 *
 * The guard is one conditional UPDATE per item:
 *   UPDATE inventory SET qty = qty - ? WHERE ... AND qty >= ?
 * If it changes 0 rows, there wasn't enough stock and the whole order rolls back.
 * There is no "read stock, then write stock" gap for two buyers to slip through.
 */
export function placeOrder(db: DB, req: OrderRequest, idempotencyKey: string): OrderResult {
  const requestHash = createHash("sha256").update(JSON.stringify(req)).digest("hex");

  const seen = db
    .prepare("SELECT request_hash, status_code, response_json FROM idempotency_keys WHERE key = ?")
    .get(idempotencyKey) as { request_hash: string; status_code: number; response_json: string } | undefined;
  if (seen) {
    if (seen.request_hash !== requestHash) {
      return { status: 422, body: { error: "idempotency_key_reused", message: "This Idempotency-Key was already used for a different order." } };
    }
    return { status: seen.status_code, body: { ...JSON.parse(seen.response_json), replayed: true } };
  }

  const store = db.prepare("SELECT id FROM stores WHERE id = ?").get(req.storeId);
  if (!store) return { status: 404, body: { error: "store_not_found" } };

  // Merge duplicate lines so {p1:2},{p1:3} becomes {p1:5}.
  const merged = new Map<number, number>();
  for (const it of req.items) merged.set(it.productId, (merged.get(it.productId) ?? 0) + it.qty);

  const decrement = db.prepare(`
    UPDATE inventory
       SET qty = qty - ?, version = version + 1,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE store_id = ? AND product_id = ? AND qty >= ?`);
  const current = db.prepare("SELECT qty FROM inventory WHERE store_id = ? AND product_id = ?");
  const price = db.prepare("SELECT price_paise FROM products WHERE id = ?");

  let result: OrderResult;
  try {
    result = tx(db, () => {
      let total = 0;
      const lines: { productId: number; qty: number; pricePaise: number }[] = [];
      for (const [productId, qty] of merged) {
        const p = price.get(productId) as { price_paise: number } | undefined;
        if (!p) throw new OutOfStock(productId, qty, 0);
        const { changes } = decrement.run(qty, req.storeId, productId, qty);
        if (changes === 0) {
          const row = current.get(req.storeId, productId) as { qty: number } | undefined;
          throw new OutOfStock(productId, qty, row?.qty ?? 0);
        }
        total += p.price_paise * qty;
        lines.push({ productId, qty, pricePaise: p.price_paise });
      }
      const { lastInsertRowid } = db
        .prepare("INSERT INTO orders (store_id, total_paise) VALUES (?, ?)")
        .run(req.storeId, total);
      const orderId = Number(lastInsertRowid);
      const insItem = db.prepare("INSERT INTO order_items (order_id, product_id, qty, price_paise) VALUES (?, ?, ?, ?)");
      for (const l of lines) insItem.run(orderId, l.productId, l.qty, l.pricePaise);

      const ok: OrderResult = { status: 201, body: { orderId, storeId: req.storeId, totalPaise: total, items: lines } };
      saveKey(db, idempotencyKey, requestHash, ok);
      return ok;
    });
  } catch (err) {
    if (!(err instanceof OutOfStock)) throw err;
    result = {
      status: 409,
      body: { error: "out_of_stock", productId: err.productId, requested: err.requested, available: err.available },
    };
    // Failed attempts are remembered too, so a retry with the same key gets the same answer.
    tx(db, () => saveKey(db, idempotencyKey, requestHash, result));
  }
  return result;
}

function saveKey(db: DB, key: string, hash: string, r: OrderResult) {
  db.prepare("INSERT INTO idempotency_keys (key, request_hash, status_code, response_json) VALUES (?, ?, ?, ?)")
    .run(key, hash, r.status, JSON.stringify(r.body));
}
