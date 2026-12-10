import Fastify, { type FastifyReply, type FastifyRequest, type FastifyServerOptions } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { SCHEMA_VERSION, type Database } from "./db/index.ts";
import { ApiError, badRequest } from "./errors.ts";
import { Auth, assertStoreAccess, bearer, unauthorized, type User } from "./auth.ts";
import { Services, distanceKm, inventory, product, store, type ChangeEvent } from "./services.ts";
import { forViewer } from "./privacy.ts";
import { computeAnalytics, computeStockouts } from "../web/src/state/logic.ts";

export interface AppOptions {
  logger?: FastifyServerOptions["logger"];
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
  /** Requests allowed per client IP and time window. false turns rate limiting off (some load tests). */
  rateLimit?: false | Partial<RateLimits>;
  /** Fastify trustProxy: true (or the proxy addresses) behind a hosting proxy such as Render, so limits see the real client IP. */
  trustProxy?: boolean | string;
}

/** Per-IP request limits. A max of 0 turns that limit off. */
export interface RateLimits {
  /** Every route (except /health), per minute. */
  global: number;
  /** POST /api/reservations and POST /api/notifications, each per minute. */
  writes: number;
  /** POST /api/auth/login, per 10 minutes (slows down password guessing). */
  login: number;
}

export const DEFAULT_RATE_LIMITS: RateLimits = { global: 300, writes: 20, login: 10 };

/** Sent with every API response. The API only returns JSON, so the CSP allows nothing to load or frame it. */
export const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "cross-origin-opener-policy": "same-origin",
};

/** For the /docs page only: scripts from this server only, nothing loaded from elsewhere, no framing. */
export const DOCS_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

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

/** Error codes for Fastify's own 4xx errors. */
const CLIENT_ERROR_CODES: Record<string, string> = {
  FST_ERR_CTP_INVALID_JSON_BODY: "invalid_json",
  FST_ERR_CTP_EMPTY_JSON_BODY: "invalid_json",
  FST_ERR_CTP_BODY_TOO_LARGE: "payload_too_large",
  FST_ERR_CTP_INVALID_MEDIA_TYPE: "unsupported_media_type",
  FST_ERR_CTP_INVALID_CONTENT_LENGTH: "bad_request",
};

/** For routes that take no query string: unknown parameters get a 400 like everywhere else. */
const NO_QUERY = { type: "object", additionalProperties: false, properties: {} } as const;

const ok = (data: unknown, meta?: Record<string, unknown>) => (meta ? { data, meta } : { data });

const VERSION = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

/** OpenAPI summaries and tags for /docs, by "METHOD /path". The request schemas come from the routes themselves. */
const ROUTE_DOCS: Record<string, [tag: string, summary: string, signedIn?: boolean]> = {
  "GET /": ["System", "API name and list of endpoints"],
  "GET /health": ["System", "Health check: database type and schema version"],
  "POST /api/auth/login": ["Sign-in", "Sign in a retailer or admin; returns a Bearer token"],
  "GET /api/auth/me": ["Sign-in", "The signed-in account", true],
  "GET /api/products": ["Products", "All products with total stock"],
  "GET /api/products/search": ["Products", "Search with aliases (doodh → milk), typo tolerance and nearest store"],
  "GET /api/products/:id": ["Products", "One product with availability per store"],
  "GET /api/stores": ["Stores", "All stores, optionally sorted by distance"],
  "GET /api/stores/:id": ["Stores", "One store with its inventory"],
  "GET /api/inventory": ["Inventory", "Inventory rows, filtered by store or product"],
  "GET /api/inventory/:productId": ["Inventory", "Inventory of one product in every store"],
  "PATCH /api/inventory/:id": ["Inventory", "Set a count or apply a change (retailer for that store, or admin)", true],
  "GET /api/movements": ["Inventory", "Stock movements (sales, restocks, holds)"],
  "POST /api/reservations": ["Reservations", "Reserve for pickup (needs an Idempotency-Key header)"],
  "GET /api/reservations": ["Reservations", "Reservations (public view hides customer details)"],
  "GET /api/reservations/:id": ["Reservations", "One reservation"],
  "PATCH /api/reservations/:id": ["Reservations", "Mark ready or completed (retailer for that store, or admin)", true],
  "DELETE /api/reservations/:id": ["Reservations", "Cancel: the shopper who made it, or a retailer for its store"],
  "GET /api/notifications": ["Alerts", "This browser's back-in-stock alerts (X-Client-Id)"],
  "POST /api/notifications": ["Alerts", "Ask to be told when a product is back in stock"],
  "DELETE /api/notifications/:id": ["Alerts", "Remove an alert"],
  "GET /api/analytics": ["Analytics", "KPIs, sales by day and low stock"],
  "GET /api/analytics/stockouts": ["Analytics", "Stockouts and estimated lost sales"],
  "GET /api/events": ["Live updates", "Server-Sent Events stream of stock and reservation changes"],
};

export function buildApp(db: Database, opts: AppOptions = {}) {
  // removeAdditional: false makes `additionalProperties: false` reject unknown fields (400)
  // instead of silently dropping them, which is Fastify's default.
  // Every request gets a random id: it is logged with server errors and returned as X-Request-Id.
  const app = Fastify({
    logger: opts.logger ?? false,
    bodyLimit: 32 * 1024,
    requestTimeout: 30_000,
    trustProxy: opts.trustProxy ?? false,
    genReqId: () => randomUUID(),
    ajv: { customOptions: { removeAdditional: false } },
  });
  const bus = new EventEmitter();
  bus.setMaxListeners(0);
  const svc = new Services(db, { now: opts.now, holdMinutes: opts.holdMinutes, emit: (e) => bus.emit("change", e) });
  const now = svc.now;
  const started = Date.now();
  const allowed = new Set(opts.corsOrigins ?? ["http://localhost:5173"]);
  const auth = new Auth(db, { secret: opts.auth?.secret ?? randomBytes(32).toString("hex"), ttlMinutes: opts.auth?.ttlMinutes ?? 120, now });

  /** The signed-in retailer or admin; 401 without a valid `Authorization: Bearer` token. */
  const requireUser = (req: FastifyRequest): Promise<User> => auth.verify(bearer(req.headers.authorization));
  /** The signed-in user if a valid token was sent, otherwise null. For reads: a bad token just means the public view. */
  const optionalUser = async (req: FastifyRequest): Promise<User | null> => {
    const token = bearer(req.headers.authorization);
    if (!token) return null;
    try {
      return await auth.verify(token);
    } catch (err) {
      if (err instanceof ApiError) return null;
      throw err;
    }
  };

  app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || allowed.has(origin)),
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Idempotency-Key", "X-Client-Id", "Authorization"],
    maxAge: 86_400,
  });

  /* ---------- rate limits and security headers ---------- */

  const limits: RateLimits | null = opts.rateLimit === false ? null : { ...DEFAULT_RATE_LIMITS, ...opts.rateLimit };
  /** Route-level limit, or false when that limit (or rate limiting) is turned off. */
  const routeLimit = (max: number | undefined, timeWindow: number) => (limits && max ? { max, timeWindow } : false);
  const writeLimit = routeLimit(limits?.writes, 60_000);
  const loginLimit = routeLimit(limits?.login, 10 * 60_000);
  if (limits?.global) {
    app.register(rateLimit, {
      global: true,
      max: limits.global,
      timeWindow: 60_000,
      // Thrown into the error handler below, so a 429 has the usual error shape (plus Retry-After).
      errorResponseBuilder: (_req, ctx) =>
        new ApiError(429, "rate_limited", `Too many requests. Please wait ${ctx.after} and try again.`, { limit: ctx.max, retryAfterSeconds: Math.ceil(ctx.ttl / 1000) }),
    });
  }

  app.addHook("onSend", async (req, reply, payload) => {
    reply.headers(SECURITY_HEADERS);
    // The /docs page (Swagger UI) runs its own same-origin scripts and uses inline styles.
    if (req.url.startsWith("/docs")) reply.header("content-security-policy", DOCS_CSP);
    reply.header("x-request-id", req.id);
    if (req.protocol === "https") reply.header("strict-transport-security", "max-age=15552000; includeSubDomains");
    if (req.url.startsWith("/api/auth/")) reply.header("cache-control", "no-store");
    return payload;
  });

  /* ---------- errors: one response shape everywhere ---------- */

  app.setErrorHandler((err: Error & { statusCode?: number; code?: string; validation?: { instancePath: string; message?: string; params?: Record<string, unknown> }[] }, req, reply) => {
    if (err instanceof ApiError) return reply.code(err.status).send({ error: { code: err.code, message: err.message, details: err.details } });
    if (err.validation) {
      const details = err.validation.map((v) => ({ field: (v.instancePath || String(v.params?.missingProperty ?? "")).replace(/^\//, "").replace(/\//g, ".") || null, message: v.message }));
      return reply.code(400).send({ error: { code: "validation_error", message: `Invalid request: ${err.message}`, details } });
    }
    if (err.statusCode && err.statusCode >= 400 && err.statusCode < 500) {
      // Fastify's own request errors (bad JSON, body too large …) have safe messages; anything else gets a generic one.
      const fastifyError = typeof err.code === "string" && err.code.startsWith("FST_");
      return reply.code(err.statusCode).send({ error: { code: CLIENT_ERROR_CODES[err.code ?? ""] ?? "bad_request", message: fastifyError ? err.message : "The request could not be processed." } });
    }
    // Unexpected: log everything server-side, but never send the stack, SQL or error text to the client.
    req.log.error({ err, requestId: req.id }, "unhandled error");
    return reply.code(500).send({ error: { code: "internal_error", message: "Something went wrong on our side. Please try again.", details: { requestId: req.id } } });
  });

  app.setNotFoundHandler((req, reply) => reply.code(404).send({ error: { code: "not_found", message: `No endpoint ${req.method} ${req.url.split("?")[0].slice(0, 200)}. See GET / for the list.` } }));

  // Release holds past their time before any API read or write, so responses never show stale holds.
  app.addHook("onRequest", async (req) => {
    if (req.url.startsWith("/api/") && !req.url.startsWith("/api/events")) await svc.expireDue();
  });

  if (opts.sweepMs !== 0) {
    const timer = setInterval(() => svc.expireDue().catch((err) => app.log.error(err, "expiry sweep failed")), opts.sweepMs ?? 30_000);
    timer.unref();
    app.addHook("onClose", async () => clearInterval(timer));
  }

  // Old data cleanup: once at start, then on a timer. Counts are logged when anything was removed.
  if (opts.cleanupMs !== 0) {
    const runCleanup = async () => {
      try {
        const removed = await svc.cleanup();
        if (Object.values(removed).some((n) => n > 0)) app.log.info({ removed }, "cleanup: removed old data");
      } catch (err) {
        app.log.error(err, "cleanup failed");
      }
    };
    app.addHook("onReady", runCleanup);
    const timer = setInterval(() => void runCleanup(), opts.cleanupMs ?? 60 * 60_000);
    timer.unref();
    app.addHook("onClose", async () => clearInterval(timer));
  }

  /* ---------- OpenAPI docs at /docs, generated from the route schemas ---------- */

  app.register(swagger, {
    openapi: {
      info: { title: "StockPulse API", version: VERSION, description: "Store inventory, pickup reservations and analytics. All stores, products and stock are sample demo data. Responses are `{ data, meta? }` or `{ error: { code, message, details } }`." },
      tags: [...new Set(Object.values(ROUTE_DOCS).map(([tag]) => tag))].map((name) => ({ name })),
      components: { securitySchemes: { bearerAuth: { type: "http", scheme: "bearer", description: "Token from POST /api/auth/login" } } },
    },
  });
  app.register(swaggerUi, { routePrefix: "/docs" });

  // Routes live in a child scope registered after the rate limiter, so its per-route limits apply.
  app.register(async (app) => {
    app.addHook("onRoute", (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      const doc = ROUTE_DOCS[`${methods[0]} ${route.url}`];
      if (!doc) return;
      const [tag, summary, signedIn] = doc;
      route.schema = { ...route.schema, tags: [tag], summary, ...(signedIn && { security: [{ bearerAuth: [] }] }) };
    });

    /* ---------- system ---------- */

    app.get("/", async () =>
      ok({
        name: "StockPulse API",
        description: "Store inventory, pickup reservations and analytics. All stores, products and stock are sample demo data.",
        version: VERSION,
        docs: "https://github.com/katrine-daniel/stockpulse/blob/main/docs/API.md",
        openapi: "/docs",
        endpoints: [
          "GET /health", "GET /docs",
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

    app.get("/health", { config: { rateLimit: false } }, async (_req, reply) => {
      try {
        await db.get("SELECT 1 AS ok");
        // databaseType says which kind is in use; the connection URL is never shown.
        return ok({ status: "ok", database: "ok", databaseType: db.kind, schemaVersion: SCHEMA_VERSION, version: VERSION, dataKind: "sample", seededAt: await svc.meta("seeded_at"), uptimeSeconds: Math.round((Date.now() - started) / 1000) });
      } catch {
        return reply.code(503).send({ error: { code: "database_unavailable", message: "The database is not reachable." } });
      }
    });

    /* ---------- sign-in (retailers and admins) ---------- */

    app.post("/api/auth/login", { config: { rateLimit: loginLimit }, schema: { body: loginBody, querystring: NO_QUERY } }, async (req) => {
      const { email, password } = req.body as { email: string; password: string };
      const r = await auth.login(email, password);
      return ok({ token: r.token, tokenType: "Bearer", expiresAt: r.expiresAt, user: r.user });
    });

    app.get("/api/auth/me", { schema: { querystring: NO_QUERY } }, async (req) => ok(await requireUser(req)));

    /* ---------- products ---------- */

    app.get("/api/products", { schema: { querystring: { type: "object", additionalProperties: false, properties: { category: { type: "string", maxLength: 40 } } } } }, async (req) => {
      const { category } = req.query as { category?: string };
      const rows = await svc.listProducts(category);
      const stock = await db.all<{ product_id: string; total: number; stores: number }>("SELECT product_id, SUM(qty) AS total, SUM(CASE WHEN qty > 0 THEN 1 ELSE 0 END) AS stores FROM inventory GROUP BY product_id");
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
        const { results, didYouMean } = await svc.search(q);
        return ok(results, { count: results.length, query: q.q ?? "", didYouMean });
      },
    );

    app.get("/api/products/:id", { schema: { params: { type: "object", properties: { id: ID } }, querystring: { type: "object", additionalProperties: false, properties: { lat: LAT, lng: LNG } } } }, async (req) => {
      const { id } = req.params as { id: string };
      const { lat, lng } = req.query as { lat?: number; lng?: number };
      const p = await svc.getProduct(id);
      const stores = await svc.listStores();
      const here = lat !== undefined && lng !== undefined ? { lat, lng } : null;
      const availability = (await svc.listInventory({ productId: id })).map((r) => {
        const s = stores.find((x) => x.id === r.store_id)!;
        return { inventoryId: r.id, storeId: r.store_id, storeName: s.name, area: s.area, qty: r.qty, updatedAt: r.updated_at, distanceKm: here ? distanceKm(here, s) : null };
      });
      availability.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
      return ok({ ...product(p), availability });
    });

    /* ---------- stores ---------- */

    app.get("/api/stores", { schema: { querystring: { type: "object", additionalProperties: false, properties: { lat: LAT, lng: LNG } } } }, async (req) => {
      const { lat, lng } = req.query as { lat?: number; lng?: number };
      const summary = await db.all<{ store_id: string; in_stock: number; units: number; last_update: string }>(
        "SELECT store_id, SUM(CASE WHEN qty > 0 THEN 1 ELSE 0 END) AS in_stock, SUM(qty) AS units, MAX(updated_at) AS last_update FROM inventory GROUP BY store_id",
      );
      const rows = (await svc.listStores()).map((s) => {
        const sum = summary.find((x) => x.store_id === s.id);
        return { ...store(s), distanceKm: lat !== undefined && lng !== undefined ? distanceKm({ lat, lng }, s) : null, itemsInStock: sum?.in_stock ?? 0, unitsOnHand: sum?.units ?? 0, lastUpdate: sum?.last_update ?? null };
      });
      if (lat !== undefined) rows.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
      return ok(rows, { count: rows.length, dataKind: "sample" });
    });

    app.get("/api/stores/:id", { schema: { querystring: NO_QUERY, params: { type: "object", properties: { id: ID } } } }, async (req) => {
      const { id } = req.params as { id: string };
      const s = await svc.getStore(id);
      return ok({ ...store(s), inventory: (await svc.listInventory({ storeId: id })).map(inventory) });
    });

    /* ---------- inventory ---------- */

    app.get("/api/inventory", { schema: { querystring: { type: "object", additionalProperties: false, properties: { storeId: ID, productId: ID } } } }, async (req) => {
      const rows = (await svc.listInventory(req.query as { storeId?: string; productId?: string })).map(inventory);
      return ok(rows, { count: rows.length });
    });

    app.get("/api/inventory/:productId", { schema: { querystring: NO_QUERY, params: { type: "object", properties: { productId: ID } } } }, async (req) => {
      const { productId } = req.params as { productId: string };
      return ok((await svc.listInventory({ productId })).map(inventory));
    });

    app.patch("/api/inventory/:id", { schema: { querystring: NO_QUERY, params: { type: "object", properties: { id: { type: "integer", minimum: 1 } } }, body: inventoryPatch } }, async (req) => {
      const user = await requireUser(req);
      const { id } = req.params as { id: number };
      assertStoreAccess(user, (await svc.getInventory(id)).store_id);
      return ok(await svc.updateInventory(id, req.body as Parameters<Services["updateInventory"]>[1]));
    });

    app.get(
      "/api/movements",
      { schema: { querystring: { type: "object", additionalProperties: false, properties: { productId: ID, storeId: ID, days: { type: "integer", minimum: 1, maximum: 90, default: 7 }, limit: { type: "integer", minimum: 1, maximum: 5000, default: 1000 } } } } },
      async (req) => {
        const rows = await svc.listMovements(req.query as { productId?: string; storeId?: string; days: number; limit: number });
        return ok(rows, { count: rows.length });
      },
    );

    /* ---------- reservations ---------- */

    app.post("/api/reservations", { config: { rateLimit: writeLimit }, schema: { body: reservationBody, querystring: NO_QUERY } }, async (req, reply) => {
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
        const r = await svc.createReservation(input, key, clientId);
        if (r.replayed) reply.header("Idempotent-Replayed", "true");
        // Only the caller who sent this request and key gets this answer, so it shows every detail.
        const body = r.body as { data?: Parameters<typeof forViewer>[0] };
        return reply.code(r.status).send(r.status === 201 && body.data ? ok({ ...body.data, redacted: false }) : r.body);
      } catch (err) {
        // Remember stock failures under the key too, so a retry gets the same answer.
        if (err instanceof ApiError && err.status === 409) await svc.rememberFailure(key, input, clientId, err);
        throw err;
      }
    });

    app.get(
      "/api/reservations",
      { schema: { querystring: { type: "object", additionalProperties: false, properties: { mine: { type: "boolean" }, storeId: ID, status: { type: "string", enum: ["open", "Reserved", "Ready", "Completed", "Cancelled", "Expired"] }, limit: { type: "integer", minimum: 1, maximum: 500, default: 200 } } } } },
      async (req) => {
        const q = req.query as { mine?: boolean; storeId?: string; status?: string; limit: number };
        const clientId = q.mine ? clientIdOf(req, true) : clientIdOf(req);
        const user = await optionalUser(req);
        const rows = (await svc.listReservations({ ...q, clientId, mineOnly: q.mine })).map((r) => forViewer(r, user));
        return ok(rows, { count: rows.length });
      },
    );

    app.get("/api/reservations/:id", { schema: { querystring: NO_QUERY, params: { type: "object", properties: { id: ID } } } }, async (req) =>
      ok(forViewer(await svc.getReservation((req.params as { id: string }).id, clientIdOf(req)), await optionalUser(req))),
    );

    app.patch(
      "/api/reservations/:id",
      { schema: { querystring: NO_QUERY, params: { type: "object", properties: { id: ID } }, body: { type: "object", required: ["status"], additionalProperties: false, properties: { status: { type: "string", enum: ["Ready", "Completed"] } } } } },
      async (req) => {
        const user = await requireUser(req);
        const { id } = req.params as { id: string };
        assertStoreAccess(user, (await svc.getReservation(id)).storeId);
        return ok(forViewer(await svc.setReservationStatus(id, (req.body as { status: "Ready" | "Completed" }).status, clientIdOf(req)), user));
      },
    );

    // The shopper who made the reservation (same X-Client-Id) can cancel it; so can a retailer or admin for its store.
    app.delete("/api/reservations/:id", { schema: { querystring: NO_QUERY, params: { type: "object", properties: { id: ID } } } }, async (req) => {
      const { id } = req.params as { id: string };
      const clientId = clientIdOf(req);
      const r = await svc.getReservation(id, clientId);
      let user: User | null = null;
      if (!r.mine) {
        const token = bearer(req.headers.authorization);
        if (!token) throw unauthorized("Only the shopper who made this reservation, or a signed-in retailer for its store, can cancel it.");
        user = await auth.verify(token);
        assertStoreAccess(user, r.storeId);
      }
      return ok(forViewer(await svc.releaseReservation(id, "Cancelled", clientId), user));
    });

    /* ---------- notifications ---------- */

    app.get("/api/notifications", { schema: { querystring: NO_QUERY } }, async (req) => ok(await svc.listNotifications(clientIdOf(req, true))));

    app.post("/api/notifications", { config: { rateLimit: writeLimit }, schema: { body: { type: "object", required: ["productId"], additionalProperties: false, properties: { productId: ID } }, querystring: NO_QUERY } }, async (req, reply) =>
      reply.code(201).send(ok(await svc.subscribe(clientIdOf(req, true), (req.body as { productId: string }).productId))),
    );

    app.delete("/api/notifications/:id", { schema: { querystring: NO_QUERY, params: { type: "object", properties: { id: { type: "integer", minimum: 1 } } } } }, async (req, reply) => {
      await svc.unsubscribe(clientIdOf(req, true), (req.params as { id: number }).id);
      return reply.code(204).send();
    });

    /* ---------- analytics ---------- */

    const scopeIds = async (storeId?: string) => {
      if (!storeId || storeId === "all") return (await svc.listStores()).map((s) => s.id);
      await svc.getStore(storeId);
      return [storeId];
    };

    app.get("/api/analytics", { schema: { querystring: { type: "object", additionalProperties: false, properties: { storeId: STORE_SCOPE } } } }, async (req) => {
      const ids = await scopeIds((req.query as { storeId?: string }).storeId);
      return ok(computeAnalytics(await svc.snapshot(), ids, now()), { dataKind: "sample", generatedAt: new Date(now()).toISOString() });
    });

    app.get("/api/analytics/stockouts", { schema: { querystring: { type: "object", additionalProperties: false, properties: { storeId: STORE_SCOPE } } } }, async (req) => {
      const ids = await scopeIds((req.query as { storeId?: string }).storeId);
      return ok(computeStockouts(await svc.snapshot(30), ids, now()), { dataKind: "sample", generatedAt: new Date(now()).toISOString(), note: "Lost sales are estimates from each item's recent sales rate." });
    });

    /* ---------- live updates (Server-Sent Events) ---------- */

    app.get("/api/events", { schema: { querystring: { type: "object", additionalProperties: false, properties: { clientId: { type: "string", pattern: CLIENT_ID.source } } } } }, (req: FastifyRequest, reply: FastifyReply) => {
      const { clientId } = req.query as { clientId?: string };
      reply.hijack();
      reply.raw.writeHead(200, {
        ...(reply.getHeaders() as Record<string, string>),
        // hijack() skips onSend, so the security headers are added here.
        ...SECURITY_HEADERS,
        "x-request-id": req.id,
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
  });

  return Object.assign(app, { services: svc, auth });
}
