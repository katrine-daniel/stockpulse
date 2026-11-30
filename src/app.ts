import Fastify from "fastify";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import type { DB } from "./db.ts";
import { placeOrder, type OrderRequest } from "./orders.ts";

/** Great-circle distance in km. */
function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number) {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

export type StockChange = {
  type: "sale" | "restock" | "set";
  storeId: number;
  productId: number;
  delta: number;
  qty: number;
  version: number;
  at: string;
};

const idParams = {
  type: "object",
  properties: { storeId: { type: "integer", minimum: 1 }, productId: { type: "integer", minimum: 1 } },
} as const;

const stockBody = {
  type: "object",
  required: ["storeId", "productId", "qty"],
  additionalProperties: false,
  properties: {
    storeId: { type: "integer", minimum: 1 },
    productId: { type: "integer", minimum: 1 },
    qty: { type: "integer", minimum: 0, maximum: 10000 },
  },
} as const;

const orderBody = {
  type: "object",
  required: ["storeId", "items"],
  additionalProperties: false,
  properties: {
    storeId: { type: "integer", minimum: 1 },
    items: {
      type: "array",
      minItems: 1,
      maxItems: 50,
      items: {
        type: "object",
        required: ["productId", "qty"],
        additionalProperties: false,
        properties: { productId: { type: "integer", minimum: 1 }, qty: { type: "integer", minimum: 1, maximum: 100 } },
      },
    },
  },
} as const;

const dashboardHtml = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");

export function buildApp(db: DB, opts: { logger?: boolean; demo?: boolean } = {}) {
  const app = Fastify({ logger: opts.logger ?? false });
  const demo = opts.demo ?? true;

  // Every stock change is published here; /events streams it to browsers (Server-Sent Events).
  const bus = new EventEmitter();
  bus.setMaxListeners(1000);
  const invRow = db.prepare("SELECT qty, version, updated_at FROM inventory WHERE store_id = ? AND product_id = ?");
  const publish = (type: StockChange["type"], storeId: number, productId: number, delta: number) => {
    const r = invRow.get(storeId, productId) as { qty: number; version: number; updated_at: string } | undefined;
    if (!r) return;
    const change: StockChange = { type, storeId, productId, delta, qty: r.qty, version: r.version, at: r.updated_at };
    bus.emit("change", change);
  };

  app.get("/", async (_req, reply) => reply.type("text/html; charset=utf-8").send(dashboardHtml));

  app.get("/health", async () => ({ status: "ok" }));

  app.get("/stores", async () => db.prepare("SELECT id, name, city, lat, lng FROM stores ORDER BY id").all());

  app.get("/products", async () =>
    db.prepare("SELECT id, sku, name, category, price_paise AS pricePaise FROM products ORDER BY id").all(),
  );

  app.get("/inventory", async () =>
    db
      .prepare("SELECT store_id AS storeId, product_id AS productId, qty, version, updated_at AS lastUpdated FROM inventory ORDER BY store_id, product_id")
      .all(),
  );

  app.get("/stats", async () => {
    const o = db.prepare("SELECT COUNT(*) AS orders, COALESCE(SUM(total_paise), 0) AS revenuePaise FROM orders").get() as { orders: number; revenuePaise: number };
    const u = db.prepare("SELECT COALESCE(SUM(qty), 0) AS unitsSold FROM order_items").get() as { unitsSold: number };
    const neg = db.prepare("SELECT COUNT(*) AS n FROM inventory WHERE qty < 0").get() as { n: number };
    const oos = db.prepare("SELECT COUNT(*) AS n FROM inventory WHERE qty = 0").get() as { n: number };
    return { orders: o.orders, revenuePaise: o.revenuePaise, unitsSold: u.unitsSold, outOfStockItems: oos.n, oversoldItems: neg.n };
  });

  app.get("/stores/:storeId/products/:productId/availability", { schema: { params: idParams } }, async (req, reply) => {
    const { storeId, productId } = req.params as { storeId: number; productId: number };
    const row = invRow.get(storeId, productId) as { qty: number; version: number; updated_at: string } | undefined;
    if (!row) return reply.code(404).send({ error: "not_found" });
    return { storeId, productId, qty: row.qty, inStock: row.qty > 0, version: row.version, lastUpdated: row.updated_at };
  });

  app.get(
    "/products/:productId/nearby",
    {
      schema: {
        params: idParams,
        querystring: {
          type: "object",
          required: ["lat", "lng"],
          properties: {
            lat: { type: "number", minimum: -90, maximum: 90 },
            lng: { type: "number", minimum: -180, maximum: 180 },
            limit: { type: "integer", minimum: 1, maximum: 20, default: 5 },
          },
        },
      },
    },
    async (req) => {
      const { productId } = req.params as { productId: number };
      const { lat, lng, limit } = req.query as { lat: number; lng: number; limit: number };
      const rows = db
        .prepare(`
          SELECT s.id AS storeId, s.name, s.lat, s.lng, i.qty, i.updated_at AS lastUpdated
            FROM inventory i JOIN stores s ON s.id = i.store_id
           WHERE i.product_id = ? AND i.qty > 0`)
        .all(productId) as { storeId: number; name: string; lat: number; lng: number; qty: number; lastUpdated: string }[];
      return rows
        .map((r) => ({ ...r, distanceKm: Math.round(distanceKm(lat, lng, r.lat, r.lng) * 10) / 10 }))
        .sort((a, b) => a.distanceKm - b.distanceKm)
        .slice(0, limit);
    },
  );

  app.post("/orders", { schema: { body: orderBody } }, async (req, reply) => {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || key.length < 8 || key.length > 100) {
      return reply.code(400).send({ error: "missing_idempotency_key", message: "Send an Idempotency-Key header (8-100 chars)." });
    }
    const body = req.body as OrderRequest;
    const result = placeOrder(db, body, key);
    const res = result.body as { replayed?: boolean; items?: { productId: number; qty: number }[] };
    if (result.status === 201 && !res.replayed) {
      for (const it of res.items ?? []) publish("sale", body.storeId, it.productId, -it.qty);
    }
    return reply.code(result.status).send(result.body);
  });

  app.post("/inventory/restock", { schema: { body: stockBody } }, async (req, reply) => {
    const { storeId, productId, qty } = req.body as { storeId: number; productId: number; qty: number };
    if (qty < 1) return reply.code(400).send({ error: "qty_must_be_positive" });
    const { changes } = db
      .prepare(`
        UPDATE inventory SET qty = qty + ?, version = version + 1,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE store_id = ? AND product_id = ?`)
      .run(qty, storeId, productId);
    if (changes === 0) return reply.code(404).send({ error: "not_found" });
    publish("restock", storeId, productId, qty);
    const r = invRow.get(storeId, productId) as { qty: number; version: number };
    return { storeId, productId, qty: r.qty, version: r.version };
  });

  // Server-Sent Events: one long-lived response per browser, one "data:" line per stock change.
  app.get("/events", (req, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    reply.raw.write("retry: 2000\n\n");
    const send = (c: StockChange) => reply.raw.write(`data: ${JSON.stringify(c)}\n\n`);
    const ping = setInterval(() => reply.raw.write(": ping\n\n"), 15000);
    bus.on("change", send);
    req.raw.on("close", () => {
      clearInterval(ping);
      bus.off("change", send);
    });
  });

  // Demo-only: set an item's stock to an exact number so the dashboard can stage the race.
  // Turn off with DEMO=off for anything real.
  if (demo) {
    app.post("/demo/set-stock", { schema: { body: stockBody } }, async (req, reply) => {
      const { storeId, productId, qty } = req.body as { storeId: number; productId: number; qty: number };
      const before = invRow.get(storeId, productId) as { qty: number } | undefined;
      if (!before) return reply.code(404).send({ error: "not_found" });
      db.prepare(`
        UPDATE inventory SET qty = ?, version = version + 1,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
         WHERE store_id = ? AND product_id = ?`).run(qty, storeId, productId);
      publish("set", storeId, productId, qty - before.qty);
      return { storeId, productId, qty };
    });
  }

  return app;
}
