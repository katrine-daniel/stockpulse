import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import type { DB } from "./db.ts";
import { SCHEMA_VERSION } from "./db.ts";
import { ApiError, badRequest } from "./errors.ts";
import { Auth, assertStoreAccess, bearer, unauthorized, type User } from "./auth.ts";
import { Services, distanceKm, inventory, product, store, type ChangeEvent } from "./services.ts";
import { forViewer } from "./privacy.ts";
import { computeAnalytics, computeStockouts } from "../web/src/state/logic.ts";

export interface AppOptions {
  logger?: boolean | { level: string };
  corsOrigins?: string[];
  holdMinutes?: number;
  /** Clock, replaceable in tests. */
  now?: () => number;
  /** How often to release expired holds in the background (ms). 0 turns the timer off. */
  sweepMs?: number;
  /** Sign-in token settings. Without a secret, a random one is used (tokens end at restart). */
  auth?: { secret?: string; ttlMinutes?: number };
  /** How often to delete old data (Services.cleanup), also run once at start (ms). 0 turns it off. */
  cleanupMs?: number;
}

/* ---------- request schemas ---------- */

const ID = { type: "string", minLength: 1, maxLength: 40, pattern: "^[A-Za-z0-9_-]+$" } as const;
const STORE_SCOPE = { type: "string", pattern: "^(all|[A-Za-z0-9_-]{1,40})$" } as const;
const LAT = { type: "number", minimum: -90, maximum: 90 } as const;
const LNG = { type: "number", minimum: -180, maximum: 180 } as const;
/** Free text (names, notes, pickup slots): no control characters and no angle brackets. Trimmed when saved. */
const SAFE_TEXT = "^[^\\u0000-\\u001F\\u007F<>]*$";
const text = (maxLength: number) => ({ type: "string", maxLength, pattern: SAFE_TEXT }) as const;

const reservationBody = {
  type: "object",
  required: ["storeId"],
  additionalProperties: false,
  properties: {
    storeId: ID,
    productId: ID,
    qty: { type: "integer", minimum: 1, maximum: 5 },
    items: {
      type: "array", minItems: 1, maxItems: 10,
      items: { type: "object", required: ["productId", "qty"], additionalProperties: false, properties: { productId: ID, qty: { type: "integer", minimum: 1, maximum: 5 } } },
    },
    customer: text(40),
    pickupSlot: text(60),
  },
} as const;

const inventoryPatch = {
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: {
    qty: { type: "integer", minimum: 0, maximum: 9999 },
    delta: { type: "integer", minimum: -9999, maximum: 9999, not: { const: 0 } },
    reason: { type: "string", enum: ["restock", "adjustment", "sale"] },
    note: text(120),
    expectedVersion: { type: "integer", minimum: 0 },
  },
} as const;

const loginBody = {
  type: "object",
  required: ["email", "password"],
  additionalProperties: false,
  properties: {
    email: { type: "string", minLength: 3, maxLength: 254, pattern: "^\\s*[^\\s@]+@[^\\s@]+\\.[^\\s@]+\\s*$" },
    password: { type: "string", minLength: 1, maxLength: 200 },
  },
} as const;

const CLIENT_ID = /^[A-Za-z0-9-]{8,64}$/;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,100}$/;

function clientIdOf(req: FastifyRequest, required: true): string;
function clientIdOf(req: FastifyRequest, required?: false): string | undefined;
function clientIdOf(req: FastifyRequest, required = false) {
  const raw = req.headers["x-client-id"];
  const id = typeof raw === "string" && CLIENT_ID.test(raw) ? raw : undefined;
  if (required && !id) throw badRequest("missing_client_id", "Send an X-Client-Id header (8–64 letters, digits or dashes) that identifies this browser.");
  return id;
}

const ok = (data: unknown, meta?: Record<string, unknown>) => (meta ? { data, meta } : { data });

export function buildApp(db: DB, opts: AppOptions = {}) {
  // removeAdditional: false makes `additionalProperties: false` reject unknown fields (400)
  // instead of silently dropping them, which is Fastify's default.
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 32 * 1024, ajv: { customOptions: { removeAdditional: false } } });
  const bus = new EventEmitter();
  bus.setMaxListeners(0);
  const svc = new Services(db, { now: opts.now, holdMinutes: opts.holdMinutes, emit: (e) => bus.emit("change", e) });
  const now = svc.now;
  const started = Date.now();
  const allowed = new Set(opts.corsOrigins ?? ["http://localhost:5173"]);
  const auth = new Auth(db, { secret: opts.auth?.secret ?? randomBytes(32).toString("hex"), ttlMinutes: opts.auth?.ttlMinutes ?? 120, now });

  /** The signed-in retailer or admin; 401 without a valid `Authorization: Bearer` token. */
  const requireUser = (req: FastifyRequest): User => auth.verify(bearer(req.headers.authorization));
  /** The signed-in user if a valid token was sent, otherwise null. For reads: a bad token just means the public view. */
  const optionalUser = (req: FastifyRequest): User | null => {
    const token = bearer(req.headers.authorization);
    if (!token) return null;
    try {
      return auth.verify(token);
    } catch {
      return null;
    }
  };

  app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || allowed.has(origin)),
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Idempotency-Key", "X-Client-Id", "Authorization"],
    maxAge: 86_400,
  });

  /* ---------- errors: one response shape everywhere ---------- */

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string; validation?: { instancePath: string; message?: string; params?: Record<string, unknown> }[] }, req, reply) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    if (err.validation) {
      const details = err.validation.map((v) => ({ field: (v.instancePath || String(v.params?.missingProperty ?? "")).replace(/^\//, "").replace(/\//g, ".") || null, message: v.message }));
      return reply.code(400).send({ error: { code: "validation_error", message: `Invalid request: ${err.message}`, details } });
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: { code: err.code === "FST_ERR_CTP_INVALID_JSON_BODY" ? "invalid_json" : "bad_request", message: err.message } });
    }
    req.log.error(err);
    return reply.code(500).send({ error: { code: "internal_error", message: "Something went wrong on our side. Please try again." } });
  });

  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: { code: "not_found", message: `No endpoint ${req.method} ${req.url.split("?")[0]}. See GET / for the list.` } }));

  // Release holds past their time before any API read or write, so responses never show stale holds.
  app.addHook("onRequest", async (req) => {
    if (req.url.startsWith("/api/") && !req.url.startsWith("/api/events")) svc.expireDue();
  });

  if (opts.sweepMs !== 0) {
    const timer = setInterval(() => svc.expireDue(), opts.sweepMs ?? 30_000);
    timer.unref();
    app.addHook("onClose", async () => clearInterval(timer));
  }

  // Old data cleanup: once at start, then on a timer. Counts are logged when anything was removed.
  if (opts.cleanupMs !== 0) {
    const runCleanup = () => {
      try {
        const removed = svc.cleanup();
        if (Object.values(removed).some((n) => n > 0)) app.log.info({ removed }, "cleanup: removed old data");
      } catch (err) {
        app.log.error(err, "cleanup failed");
      }
    };
    app.addHook("onReady", async () => runCleanup());
    const timer = setInterval(runCleanup, opts.cleanupMs ?? 60 * 60_000);
    timer.unref();
    app.addHook("onClose", async () => clearInterval(timer));
  }

  /* ---------- system ---------- */

  app.get("/", async () =>
    ok({
      name: "StockPulse API",
      description: "Store inventory, pickup reservations and analytics. All stores, products and stock are sample demo data.",
      docs: "https://github.com/katrine-daniel/stockpulse/blob/main/docs/API.md",
      endpoints: [
        "GET /health",
        "POST /api/auth/login", "GET /api/auth/me",
        "GET /api/products", "GET /api/products/search", "GET /api/products/:id",
        "GET /api/stores", "GET /api/stores/:id",
        "GET /api/inventory", "GET /api/inventory/:productId", "PATCH /api/inventory/:id",
        "GET /api/movements",
        "POST /api/reservations", "GET /api/reservations", "GET /api/reservations/:id", "PATCH /api/reservations/:id", "DELETE /api/reservations/:id",
        "GET /api/notifications", "POST /api/notifications", "DELETE /api/notifications/:id",
        "GET /api/analytics", "GET /api/analytics/stockouts",
        "GET /api/events",
      ],
    }),
  );

  app.get("/health", async (_req, reply) => {
    try {
      db.prepare("SELECT 1").get();
      return ok({ status: "ok", database: "ok", schemaVersion: SCHEMA_VERSION, dataKind: "sample", seededAt: svc.meta("seeded_at"), uptimeSeconds: Math.round((Date.now() - started) / 1000) });
    } catch {
      return reply.code(503).send({ error: { code: "database_unavailable", message: "The database is not reachable." } });
    }
  });

  /* ---------- sign-in (retailers and admins) ---------- */

  app.post("/api/auth/login", { schema: { body: loginBody } }, async (req) => {
    const { email, password } = req.body as { email: string; password: string };
    const r = auth.login(email, password);
    return ok({ token: r.token, tokenType: "Bearer", expiresAt: r.expiresAt, user: r.user });
  });

  app.get("/api/auth/me", async (req) => ok(requireUser(req)));

  /* ---------- products ---------- */

  app.get("/api/products", { schema: { querystring: { type: "object", additionalProperties: false, properties: { category: { type: "string", maxLength: 40 } } } } }, async (req) => {
    const { category } = req.query as { category?: string };
    const rows = svc.listProducts(category);
    const stock = db.prepare("SELECT product_id, SUM(qty) AS total, SUM(qty > 0) AS stores FROM inventory GROUP BY product_id").all() as { product_id: string; total: number; stores: number }[];
    const byId = new Map(stock.map((s) => [s.product_id, s]));
    return ok(rows.map((r) => ({ ...product(r), totalQty: byId.get(r.id)?.total ?? 0, storesInStock: byId.get(r.id)?.stores ?? 0 })), { count: rows.length, dataKind: "sample" });
  });

  app.get(
    "/api/products/search",
    {
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            q: { type: "string", maxLength: 100 },
            category: { type: "string", maxLength: 40 },
            inStock: { type: "boolean" },
            lat: LAT,
            lng: LNG,
            sort: { type: "string", enum: ["relevance", "nearest", "price-asc", "price-desc", "name"] },
            limit: { type: "integer", minimum: 1, maximum: 100, default: 50 },
          },
        },
      },
    },
    async (req) => {
      const q = req.query as { q?: string; category?: string; inStock?: boolean; lat?: number; lng?: number; sort?: string; limit: number };
      if ((q.lat === undefined) !== (q.lng === undefined)) throw badRequest("invalid_location", "Send both lat and lng, or neither.");
      const results = svc.search(q);
      return ok(results, { count: results.length, query: q.q ?? "" });
    },
  );

  app.get("/api/products/:id", { schema: { params: { type: "object", properties: { id: ID } }, querystring: { type: "object", additionalProperties: false, properties: { lat: LAT, lng: LNG } } } }, async (req) => {
    const { id } = req.params as { id: string };
    const { lat, lng } = req.query as { lat?: number; lng?: number };
    const p = svc.getProduct(id);
    const stores = svc.listStores();
    const here = lat !== undefined && lng !== undefined ? { lat, lng } : null;
    const availability = svc.listInventory({ productId: id }).map((r) => {
      const s = stores.find((x) => x.id === r.store_id)!;
      return { inventoryId: r.id, storeId: r.store_id, storeName: s.name, area: s.area, qty: r.qty, updatedAt: r.updated_at, distanceKm: here ? distanceKm(here, s) : null };
    });
    availability.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
    return ok({ ...product(p), availability });
  });

  /* ---------- stores ---------- */

  app.get("/api/stores", { schema: { querystring: { type: "object", additionalProperties: false, properties: { lat: LAT, lng: LNG } } } }, async (req) => {
    const { lat, lng } = req.query as { lat?: number; lng?: number };
    const summary = db.prepare("SELECT store_id, SUM(qty > 0) AS in_stock, SUM(qty) AS units, MAX(updated_at) AS last_update FROM inventory GROUP BY store_id").all() as { store_id: string; in_stock: number; units: number; last_update: string }[];
    const rows = svc.listStores().map((s) => {
      const sum = summary.find((x) => x.store_id === s.id);
      return { ...store(s), distanceKm: lat !== undefined && lng !== undefined ? distanceKm({ lat, lng }, s) : null, itemsInStock: sum?.in_stock ?? 0, unitsOnHand: sum?.units ?? 0, lastUpdate: sum?.last_update ?? null };
    });
    if (lat !== undefined) rows.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
    return ok(rows, { count: rows.length, dataKind: "sample" });
  });

  app.get("/api/stores/:id", { schema: { params: { type: "object", properties: { id: ID } } } }, async (req) => {
    const { id } = req.params as { id: string };
    const s = svc.getStore(id);
    return ok({ ...store(s), inventory: svc.listInventory({ storeId: id }).map(inventory) });
  });

  /* ---------- inventory ---------- */

  app.get("/api/inventory", { schema: { querystring: { type: "object", additionalProperties: false, properties: { storeId: ID, productId: ID } } } }, async (req) => {
    const rows = svc.listInventory(req.query as { storeId?: string; productId?: string }).map(inventory);
    return ok(rows, { count: rows.length });
  });

  app.get("/api/inventory/:productId", { schema: { params: { type: "object", properties: { productId: ID } } } }, async (req) => {
    const { productId } = req.params as { productId: string };
    return ok(svc.listInventory({ productId }).map(inventory));
  });

  app.patch("/api/inventory/:id", { schema: { params: { type: "object", properties: { id: { type: "integer", minimum: 1 } } }, body: inventoryPatch } }, async (req) => {
    const user = requireUser(req);
    const { id } = req.params as { id: number };
    assertStoreAccess(user, svc.getInventory(id).store_id);
    return ok(svc.updateInventory(id, req.body as Parameters<Services["updateInventory"]>[1]));
  });

  app.get(
    "/api/movements",
    { schema: { querystring: { type: "object", additionalProperties: false, properties: { productId: ID, storeId: ID, days: { type: "integer", minimum: 1, maximum: 90, default: 7 }, limit: { type: "integer", minimum: 1, maximum: 5000, default: 1000 } } } } },
    async (req) => {
      const rows = svc.listMovements(req.query as { productId?: string; storeId?: string; days: number; limit: number });
      return ok(rows, { count: rows.length });
    },
  );

  /* ---------- reservations ---------- */

  app.post("/api/reservations", { schema: { body: reservationBody } }, async (req, reply) => {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !IDEMPOTENCY_KEY.test(key)) {
      throw badRequest("missing_idempotency_key", "Send an Idempotency-Key header (8–100 letters, digits or _ . : -). Reuse it when retrying the same request.");
    }
    const b = req.body as { storeId: string; productId?: string; qty?: number; items?: { productId: string; qty: number }[]; customer?: string; pickupSlot?: string };
    if (!b.items && !b.productId) throw badRequest("invalid_body", 'Send "items" or "productId".');
    if (b.items && b.productId) throw badRequest("invalid_body", 'Send either "items" or "productId", not both.');
    const input = { storeId: b.storeId, items: b.items ?? [{ productId: b.productId!, qty: b.qty ?? 1 }], customer: b.customer, pickupSlot: b.pickupSlot };
    const clientId = clientIdOf(req);
    try {
      const r = svc.createReservation(input, key, clientId);
      if (r.replayed) reply.header("Idempotent-Replayed", "true");
      // Only the caller who sent this request and key gets this answer, so it shows every detail.
      const body = r.body as { data?: Parameters<typeof forViewer>[0] };
      return reply.code(r.status).send(r.status === 201 && body.data ? ok({ ...body.data, redacted: false }) : r.body);
    } catch (err) {
      // Remember stock failures under the key too, so a retry gets the same answer.
      if (err instanceof ApiError && err.status === 409) svc.rememberFailure(key, input, clientId, err);
      throw err;
    }
  });

  app.get(
    "/api/reservations",
    { schema: { querystring: { type: "object", additionalProperties: false, properties: { mine: { type: "boolean" }, storeId: ID, status: { type: "string", enum: ["open", "Reserved", "Ready", "Completed", "Cancelled", "Expired"] }, limit: { type: "integer", minimum: 1, maximum: 500, default: 200 } } } } },
    async (req) => {
      const q = req.query as { mine?: boolean; storeId?: string; status?: string; limit: number };
      const clientId = q.mine ? clientIdOf(req, true) : clientIdOf(req);
      const user = optionalUser(req);
      const rows = svc.listReservations({ ...q, clientId, mineOnly: q.mine }).map((r) => forViewer(r, user));
      return ok(rows, { count: rows.length });
    },
  );

  app.get("/api/reservations/:id", { schema: { params: { type: "object", properties: { id: ID } } } }, async (req) =>
    ok(forViewer(svc.getReservation((req.params as { id: string }).id, clientIdOf(req)), optionalUser(req))),
  );

  app.patch(
    "/api/reservations/:id",
    { schema: { params: { type: "object", properties: { id: ID } }, body: { type: "object", required: ["status"], additionalProperties: false, properties: { status: { type: "string", enum: ["Ready", "Completed"] } } } } },
    async (req) => {
      const user = requireUser(req);
      const { id } = req.params as { id: string };
      assertStoreAccess(user, svc.getReservation(id).storeId);
      return ok(forViewer(svc.setReservationStatus(id, (req.body as { status: "Ready" | "Completed" }).status, clientIdOf(req)), user));
    },
  );

  // The shopper who made the reservation (same X-Client-Id) can cancel it; so can a retailer or admin for its store.
  app.delete("/api/reservations/:id", { schema: { params: { type: "object", properties: { id: ID } } } }, async (req) => {
    const { id } = req.params as { id: string };
    const clientId = clientIdOf(req);
    const r = svc.getReservation(id, clientId);
    let user: User | null = null;
    if (!r.mine) {
      const token = bearer(req.headers.authorization);
      if (!token) throw unauthorized("Only the shopper who made this reservation, or a signed-in retailer for its store, can cancel it.");
      user = auth.verify(token);
      assertStoreAccess(user, r.storeId);
    }
    return ok(forViewer(svc.releaseReservation(id, "Cancelled", clientId), user));
  });

  /* ---------- notifications ---------- */

  app.get("/api/notifications", async (req) => ok(svc.listNotifications(clientIdOf(req, true))));

  app.post("/api/notifications", { schema: { body: { type: "object", required: ["productId"], additionalProperties: false, properties: { productId: ID } } } }, async (req, reply) =>
    reply.code(201).send(ok(svc.subscribe(clientIdOf(req, true), (req.body as { productId: string }).productId))),
  );

  app.delete("/api/notifications/:id", { schema: { params: { type: "object", properties: { id: { type: "integer", minimum: 1 } } } } }, async (req, reply) => {
    svc.unsubscribe(clientIdOf(req, true), (req.params as { id: number }).id);
    return reply.code(204).send();
  });

  /* ---------- analytics ---------- */

  const scopeIds = (storeId?: string) => {
    if (!storeId || storeId === "all") return svc.listStores().map((s) => s.id);
    svc.getStore(storeId);
    return [storeId];
  };

  app.get("/api/analytics", { schema: { querystring: { type: "object", additionalProperties: false, properties: { storeId: STORE_SCOPE } } } }, async (req) => {
    const ids = scopeIds((req.query as { storeId?: string }).storeId);
    return ok(computeAnalytics(svc.snapshot(), ids, now()), { dataKind: "sample", generatedAt: new Date(now()).toISOString() });
  });

  app.get("/api/analytics/stockouts", { schema: { querystring: { type: "object", additionalProperties: false, properties: { storeId: STORE_SCOPE } } } }, async (req) => {
    const ids = scopeIds((req.query as { storeId?: string }).storeId);
    return ok(computeStockouts(svc.snapshot(30), ids, now()), { dataKind: "sample", generatedAt: new Date(now()).toISOString(), note: "Lost sales are estimates from each item's recent sales rate." });
  });

  /* ---------- live updates (Server-Sent Events) ---------- */

  app.get("/api/events", { schema: { querystring: { type: "object", additionalProperties: false, properties: { clientId: { type: "string", pattern: CLIENT_ID.source } } } } }, (req: FastifyRequest, reply: FastifyReply) => {
    const { clientId } = req.query as { clientId?: string };
    reply.hijack();
    reply.raw.writeHead(200, {
      ...(reply.getHeaders() as Record<string, string>),
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    reply.raw.write("retry: 3000\n\n");
    const send = (e: ChangeEvent) => {
      if (e.type === "notification" && e.clientId !== clientId) return;
      // Everyone on the stream gets reservation changes, so they carry the public view only.
      const payload = e.type === "notification" ? { type: e.type, notification: e.notification } : e.type === "reservation" ? { type: e.type, reservation: forViewer({ ...e.reservation, mine: false }, null) } : e;
      reply.raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    };
    const ping = setInterval(() => reply.raw.write(": ping\n\n"), 20_000);
    bus.on("change", send);
    req.raw.on("close", () => {
      clearInterval(ping);
      bus.off("change", send);
    });
  });

  return Object.assign(app, { services: svc, auth });
}
