/**
 * Data access and business rules. Every function reads or writes the database; nothing here
 * returns canned data. Writes that touch stock run inside one transaction.
 */
import { createHash, randomBytes } from "node:crypto";
import { tx, type DB } from "./db.ts";
import { ApiError, badRequest, conflict, notFound } from "./errors.ts";
import type { DemoData } from "../web/src/state/logic.ts";
import type { MovementType, Order, OrderStatus } from "../web/src/data/types.ts";

/* ---------- row types and mappers ---------- */

export interface ProductRow {
  id: string; sku: string; name: string; brand: string; category: string; unit: string; price: number; mrp: number;
  description: string; icon: string; rating: number; reviews: number; reorder_level: number;
}
export interface StoreRow { id: string; name: string; area: string; address: string; lat: number; lng: number; hours: string; is_sample: number }
export interface InventoryRow { id: number; store_id: string; product_id: string; qty: number; version: number; updated_at: string }
interface ReservationRow {
  id: string; pickup_code: string; store_id: string; customer: string; client_id: string | null; channel: "Pickup" | "In-store";
  status: OrderStatus; pickup_slot: string | null; created_at: string; expires_at: string | null; updated_at: string; is_sample: number;
}
interface MovementRow { id: number; at: string; store_id: string; product_id: string; type: MovementType; delta: number; qty_after: number; note: string | null; reservation_id: string | null }
interface NotificationRow { id: number; client_id: string; product_id: string; type: string; created_at: string; notified_at: string | null; notified_store_id: string | null }

export const product = (r: ProductRow) => ({
  id: r.id, sku: r.sku, name: r.name, brand: r.brand, category: r.category, unit: r.unit, price: r.price, mrp: r.mrp,
  description: r.description, icon: r.icon, rating: r.rating, reviews: r.reviews, reorderLevel: r.reorder_level,
});
export const store = (r: StoreRow) => ({ id: r.id, name: r.name, area: r.area, address: r.address, lat: r.lat, lng: r.lng, hours: r.hours, sample: r.is_sample === 1 });
export const inventory = (r: InventoryRow) => ({ id: r.id, storeId: r.store_id, productId: r.product_id, qty: r.qty, version: r.version, updatedAt: r.updated_at });
export const movement = (r: MovementRow) => ({
  id: String(r.id), at: r.at, storeId: r.store_id, productId: r.product_id, type: r.type, delta: r.delta, qtyAfter: r.qty_after,
  note: r.note ?? undefined, reservationId: r.reservation_id ?? undefined,
});
export const notification = (r: NotificationRow) => ({
  id: r.id, productId: r.product_id, type: r.type, createdAt: r.created_at, notifiedAt: r.notified_at ?? undefined, notifiedStoreId: r.notified_store_id ?? undefined,
});

export type Reservation = Order & { total: number; sample: boolean };
export type Movement = ReturnType<typeof movement>;
export type Notification = ReturnType<typeof notification>;
export type InventoryItem = ReturnType<typeof inventory>;

/** Change events, pushed to browsers over SSE by app.ts. */
export type ChangeEvent =
  | { type: "inventory"; inventory: InventoryItem; movement: Movement }
  | { type: "reservation"; reservation: Reservation }
  | { type: "notification"; clientId: string; notification: Notification };

const iso = (ms: number) => new Date(ms).toISOString();

/** Great-circle distance in km. */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 100) / 100;
}

export class Services {
  readonly db: DB;
  readonly now: () => number;
  readonly holdMinutes: number;
  readonly emit: (e: ChangeEvent) => void;

  constructor(db: DB, opts: { now?: () => number; holdMinutes?: number; emit?: (e: ChangeEvent) => void } = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
    this.holdMinutes = opts.holdMinutes ?? 120;
    this.emit = opts.emit ?? (() => {});
  }

  /* ---------- catalogue ---------- */

  listProducts(category?: string): ProductRow[] {
    return category
      ? (this.db.prepare("SELECT * FROM products WHERE category = ? ORDER BY id").all(category) as unknown as ProductRow[])
      : (this.db.prepare("SELECT * FROM products ORDER BY id").all() as unknown as ProductRow[]);
  }

  getProduct(id: string): ProductRow {
    const row = this.db.prepare("SELECT * FROM products WHERE id = ?").get(id) as unknown as ProductRow | undefined;
    if (!row) throw notFound("Product", id);
    return row;
  }

  listStores(): StoreRow[] {
    return this.db.prepare("SELECT * FROM stores ORDER BY id").all() as unknown as StoreRow[];
  }

  getStore(id: string): StoreRow {
    const row = this.db.prepare("SELECT * FROM stores WHERE id = ?").get(id) as unknown as StoreRow | undefined;
    if (!row) throw notFound("Store", id);
    return row;
  }

  /**
   * Product search: text match on name, brand, category and description, optional category and
   * in-stock filters, and the nearest store with stock when a location is given.
   */
  search(q: { q?: string; category?: string; inStock?: boolean; lat?: number; lng?: number; sort?: string; limit?: number }) {
    const terms = (q.q ?? "").toLowerCase().split(/\s+/).filter(Boolean).slice(0, 5);
    const where: string[] = [];
    const args: string[] = [];
    for (const t of terms) {
      where.push("(lower(name) LIKE ? ESCAPE '\\' OR lower(brand) LIKE ? ESCAPE '\\' OR lower(category) LIKE ? ESCAPE '\\' OR lower(description) LIKE ? ESCAPE '\\')");
      const like = `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      args.push(like, like, like, like);
    }
    if (q.category) {
      where.push("category = ?");
      args.push(q.category);
    }
    const rows = this.db.prepare(`SELECT * FROM products ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`).all(...args) as unknown as ProductRow[];
    const stores = this.listStores();
    const inv = this.db.prepare("SELECT store_id, product_id, qty, updated_at FROM inventory WHERE qty > 0").all() as { store_id: string; product_id: string; qty: number; updated_at: string }[];
    const byProduct = new Map<string, typeof inv>();
    for (const r of inv) byProduct.set(r.product_id, [...(byProduct.get(r.product_id) ?? []), r]);
    const here = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null;

    let results = rows.map((p) => {
      const stock = (byProduct.get(p.id) ?? []).map((r) => {
        const s = stores.find((x) => x.id === r.store_id)!;
        return { storeId: r.store_id, qty: r.qty, updatedAt: r.updated_at, distanceKm: here ? distanceKm(here, s) : null };
      });
      stock.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
      // Relevance: name starts with the first term, then name contains it, then anything else.
      const name = p.name.toLowerCase();
      const relevance = terms.length ? (name.startsWith(terms[0]) ? 0 : name.includes(terms[0]) ? 1 : 2) : 0;
      return { product: product(p), nearest: stock[0] ?? null, storesInStock: stock.length, totalQty: stock.reduce((n, s) => n + s.qty, 0), relevance };
    });
    if (q.inStock) results = results.filter((r) => r.storesInStock > 0);
    const sort = q.sort ?? (terms.length ? "relevance" : "nearest");
    results.sort((a, b) => {
      if (sort === "price-asc") return a.product.price - b.product.price;
      if (sort === "price-desc") return b.product.price - a.product.price;
      if (sort === "name") return a.product.name.localeCompare(b.product.name);
      if (sort === "relevance" && a.relevance !== b.relevance) return a.relevance - b.relevance;
      return (a.nearest?.distanceKm ?? (a.nearest ? 0 : 999)) - (b.nearest?.distanceKm ?? (b.nearest ? 0 : 999)) || a.product.name.localeCompare(b.product.name);
    });
    return results.slice(0, q.limit ?? 50).map(({ relevance: _r, ...rest }) => rest);
  }

  /* ---------- inventory ---------- */

  listInventory(filter: { productId?: string; storeId?: string } = {}): InventoryRow[] {
    if (filter.productId) this.getProduct(filter.productId);
    if (filter.storeId) this.getStore(filter.storeId);
    const where: string[] = [];
    const args: string[] = [];
    if (filter.productId) { where.push("product_id = ?"); args.push(filter.productId); }
    if (filter.storeId) { where.push("store_id = ?"); args.push(filter.storeId); }
    return this.db.prepare(`SELECT * FROM inventory ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY store_id, product_id`).all(...args) as unknown as InventoryRow[];
  }

  getInventory(id: number): InventoryRow {
    const row = this.db.prepare("SELECT * FROM inventory WHERE id = ?").get(id) as unknown as InventoryRow | undefined;
    if (!row) throw notFound("Inventory record", String(id));
    return row;
  }

  /**
   * Sets a count (`qty`) or applies a change (`delta`, e.g. +20 for a restock). With
   * `expectedVersion`, the update only applies if nobody changed the row since it was read.
   */
  updateInventory(id: number, body: { qty?: number; delta?: number; reason?: "restock" | "adjustment" | "sale"; note?: string; expectedVersion?: number }) {
    if ((body.qty === undefined) === (body.delta === undefined)) throw badRequest("invalid_body", 'Send exactly one of "qty" (new count) or "delta" (change).');
    const at = iso(this.now());
    const { row, mv } = tx(this.db, () => {
      const before = this.getInventory(id);
      if (body.expectedVersion !== undefined && body.expectedVersion !== before.version) {
        throw conflict("version_conflict", "This stock count changed since you loaded it. Reload and try again.", { currentVersion: before.version, currentQty: before.qty });
      }
      const target = body.qty ?? before.qty + body.delta!;
      if (target < 0) throw conflict("insufficient_stock", `Only ${before.qty} in stock; can't remove ${-body.delta!}.`, { available: before.qty });
      const delta = target - before.qty;
      const type: MovementType = body.reason ?? (body.qty !== undefined ? "adjustment" : delta >= 0 ? "restock" : "sale");
      // Conditional update: guards against a concurrent change between the read and the write.
      const res = this.db.prepare("UPDATE inventory SET qty = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?").run(target, at, id, before.version);
      if (res.changes === 0) throw conflict("version_conflict", "This stock count changed while saving. Try again.");
      const mvId = Number(
        this.db.prepare("INSERT INTO movements (at, store_id, product_id, type, delta, qty_after, note) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(at, before.store_id, before.product_id, type, delta, target, body.note?.trim() || (type === "restock" ? "Restock" : type === "adjustment" ? "Manual count" : null)).lastInsertRowid,
      );
      if (target > 0) this.fireAlerts(before.product_id, before.store_id, at);
      return { row: this.getInventory(id), mv: this.getMovement(mvId) };
    });
    this.emit({ type: "inventory", inventory: inventory(row), movement: mv });
    this.flushAlerts();
    return { inventory: inventory(row), movement: mv };
  }

  private getMovement(id: number) {
    return movement(this.db.prepare("SELECT * FROM movements WHERE id = ?").get(id) as unknown as MovementRow);
  }

  listMovements(filter: { productId?: string; storeId?: string; days?: number; limit?: number }) {
    const where = ["at >= ?"];
    const args: (string | number)[] = [iso(this.now() - (filter.days ?? 7) * 86_400_000)];
    if (filter.productId) { where.push("product_id = ?"); args.push(filter.productId); }
    if (filter.storeId) { where.push("store_id = ?"); args.push(filter.storeId); }
    args.push(filter.limit ?? 1000);
    return (this.db.prepare(`SELECT * FROM movements WHERE ${where.join(" AND ")} ORDER BY at DESC, id DESC LIMIT ?`).all(...args) as unknown as MovementRow[]).map(movement);
  }

  /* ---------- reservations ---------- */

  private reservationFrom(r: ReservationRow, clientId?: string): Reservation {
    const items = this.db.prepare("SELECT product_id, qty, price FROM reservation_items WHERE reservation_id = ? ORDER BY product_id").all(r.id) as { product_id: string; qty: number; price: number }[];
    const lines = items.map((i) => ({ productId: i.product_id, qty: i.qty, price: i.price }));
    return {
      id: r.id, pickupCode: r.pickup_code, storeId: r.store_id, customer: r.customer, items: lines, status: r.status, channel: r.channel,
      mine: Boolean(clientId && r.client_id === clientId), pickupSlot: r.pickup_slot ?? undefined, createdAt: r.created_at,
      expiresAt: r.expires_at ?? undefined, total: lines.reduce((n, l) => n + l.qty * l.price, 0), sample: r.is_sample === 1,
    };
  }

  getReservation(id: string, clientId?: string): Reservation {
    const row = this.db.prepare("SELECT * FROM reservations WHERE id = ?").get(id) as unknown as ReservationRow | undefined;
    if (!row) throw notFound("Reservation", id);
    return this.reservationFrom(row, clientId);
  }

  listReservations(f: { clientId?: string; mineOnly?: boolean; storeId?: string; status?: string; limit?: number }) {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (f.mineOnly) { where.push("client_id = ?"); args.push(f.clientId ?? "-"); }
    if (f.storeId) { where.push("store_id = ?"); args.push(f.storeId); }
    if (f.status === "open") where.push("status IN ('Reserved', 'Ready')");
    else if (f.status) { where.push("status = ?"); args.push(f.status); }
    args.push(f.limit ?? 200);
    const rows = this.db.prepare(`SELECT * FROM reservations ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT ?`).all(...args) as unknown as ReservationRow[];
    return rows.map((r) => this.reservationFrom(r, f.clientId));
  }

  /**
   * Creates a pickup reservation. Never oversells: each line is a conditional
   * `UPDATE ... WHERE qty >= ?` inside one transaction, so the whole reservation either takes all
   * its units or none. The Idempotency-Key makes retries return the first answer instead of
   * reserving twice.
   */
  createReservation(input: { storeId: string; items: { productId: string; qty: number }[]; customer?: string; pickupSlot?: string }, key: string, clientId?: string): { status: number; body: unknown; replayed: boolean } {
    const hash = createHash("sha256").update(JSON.stringify({ ...input, clientId: clientId ?? null })).digest("hex");
    const seen = this.db.prepare("SELECT request_hash, status_code, response_json FROM idempotency_keys WHERE key = ?").get(key) as { request_hash: string; status_code: number; response_json: string } | undefined;
    if (seen) {
      if (seen.request_hash !== hash) throw new ApiError(422, "idempotency_key_reused", "This Idempotency-Key was already used for a different request.");
      const body = JSON.parse(seen.response_json);
      // Replays show the reservation as it is now (it may have been cancelled since).
      if (seen.status_code === 201 && body?.data?.id) body.data = this.getReservation(body.data.id, clientId);
      return { status: seen.status_code, body, replayed: true };
    }

    const merged = new Map<string, number>();
    for (const it of input.items) merged.set(it.productId, (merged.get(it.productId) ?? 0) + it.qty);
    for (const [, q] of merged) if (q > 5) throw badRequest("too_many_units", "At most 5 units of a product per reservation.");

    const now = this.now();
    const at = iso(now);
    const save = (status: number, body: unknown) =>
      this.db.prepare("INSERT INTO idempotency_keys (key, request_hash, status_code, response_json, created_at) VALUES (?, ?, ?, ?, ?)").run(key, hash, status, JSON.stringify(body), at);

    let events: ChangeEvent[] = [];
    const result = tx(this.db, () => {
      this.getStore(input.storeId);
      const id = `ORD-${randomBytes(4).toString("hex").toUpperCase()}`;
      const code = `SP-${1000 + (randomBytes(2).readUInt16BE() % 9000)}`;
      const decrement = this.db.prepare("UPDATE inventory SET qty = qty - ?, version = version + 1, updated_at = ? WHERE store_id = ? AND product_id = ? AND qty >= ?");
      const lines: { productId: string; qty: number; price: number }[] = [];
      events = [];
      for (const [productId, qty] of merged) {
        const p = this.db.prepare("SELECT price FROM products WHERE id = ?").get(productId) as { price: number } | undefined;
        if (!p) throw notFound("Product", productId);
        if (decrement.run(qty, at, input.storeId, productId, qty).changes === 0) {
          const row = this.db.prepare("SELECT qty FROM inventory WHERE store_id = ? AND product_id = ?").get(input.storeId, productId) as { qty: number } | undefined;
          throw new ApiError(409, "insufficient_stock", `Only ${row?.qty ?? 0} left of ${productId} at ${input.storeId}.`, { productId, requested: qty, available: row?.qty ?? 0 });
        }
        lines.push({ productId, qty, price: p.price });
      }
      this.db.prepare(`INSERT INTO reservations (id, pickup_code, store_id, customer, client_id, channel, status, pickup_slot, created_at, expires_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 'Pickup', 'Reserved', ?, ?, ?, ?)`)
        .run(id, code, input.storeId, (input.customer ?? "").trim().slice(0, 40) || "Guest", clientId ?? null, input.pickupSlot?.trim() || null, at, iso(now + this.holdMinutes * 60_000), at);
      const insItem = this.db.prepare("INSERT INTO reservation_items (reservation_id, product_id, qty, price) VALUES (?, ?, ?, ?)");
      for (const l of lines) {
        insItem.run(id, l.productId, l.qty, l.price);
        const inv = this.db.prepare("SELECT * FROM inventory WHERE store_id = ? AND product_id = ?").get(input.storeId, l.productId) as unknown as InventoryRow;
        const mvId = Number(this.db.prepare("INSERT INTO movements (at, store_id, product_id, type, delta, qty_after, note, reservation_id) VALUES (?, ?, ?, 'reservation', ?, ?, ?, ?)")
          .run(at, input.storeId, l.productId, -l.qty, inv.qty, `${id} · pickup hold`, id).lastInsertRowid);
        events.push({ type: "inventory", inventory: inventory(inv), movement: this.getMovement(mvId) });
      }
      const reservation = this.getReservation(id, clientId);
      const body = { data: reservation };
      save(201, body);
      events.push({ type: "reservation", reservation: { ...reservation, mine: false } });
      return { status: 201, body };
    });

    events.forEach(this.emit);
    return { ...result, replayed: false };
  }

  /** Records a failed attempt under its key, so retrying the same request gets the same answer. */
  rememberFailure(key: string, input: unknown, clientId: string | undefined, err: ApiError) {
    const hash = createHash("sha256").update(JSON.stringify({ ...(input as object), clientId: clientId ?? null })).digest("hex");
    const body = { error: { code: err.code, message: err.message, details: err.details } };
    this.db.prepare("INSERT OR IGNORE INTO idempotency_keys (key, request_hash, status_code, response_json, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(key, hash, err.status, JSON.stringify(body), iso(this.now()));
  }

  /** Moves an open reservation to Ready or Completed (retailer actions). */
  setReservationStatus(id: string, status: "Ready" | "Completed", clientId?: string) {
    const at = iso(this.now());
    tx(this.db, () => {
      const r = this.getReservation(id);
      const allowed = status === "Ready" ? r.status === "Reserved" : r.status === "Reserved" || r.status === "Ready";
      if (!allowed) throw conflict("invalid_transition", `A ${r.status.toLowerCase()} reservation can't be marked ${status.toLowerCase()}.`);
      this.db.prepare("UPDATE reservations SET status = ?, updated_at = ?, expires_at = CASE WHEN ? = 'Completed' THEN NULL ELSE expires_at END WHERE id = ?").run(status, at, status, id);
    });
    const res = this.getReservation(id, clientId);
    this.emit({ type: "reservation", reservation: { ...res, mine: false } });
    return res;
  }

  /** Cancels (or expires) an open reservation and puts its units back on the shelf. */
  releaseReservation(id: string, why: "Cancelled" | "Expired", clientId?: string) {
    const at = iso(this.now());
    const events: ChangeEvent[] = [];
    tx(this.db, () => {
      const r = this.getReservation(id);
      if (r.status !== "Reserved" && r.status !== "Ready") {
        throw conflict("not_cancellable", `This reservation is already ${r.status.toLowerCase()}.`, { status: r.status });
      }
      // Status change first, guarded on the old status, so a release can only happen once.
      const changed = this.db.prepare("UPDATE reservations SET status = ?, updated_at = ? WHERE id = ? AND status IN ('Reserved', 'Ready')").run(why, at, id).changes;
      if (changed === 0) throw conflict("not_cancellable", "This reservation changed while cancelling. Reload and try again.");
      for (const l of r.items) {
        this.db.prepare("UPDATE inventory SET qty = qty + ?, version = version + 1, updated_at = ? WHERE store_id = ? AND product_id = ?").run(l.qty, at, r.storeId, l.productId);
        const inv = this.db.prepare("SELECT * FROM inventory WHERE store_id = ? AND product_id = ?").get(r.storeId, l.productId) as unknown as InventoryRow;
        const mvId = Number(this.db.prepare("INSERT INTO movements (at, store_id, product_id, type, delta, qty_after, note, reservation_id) VALUES (?, ?, ?, 'release', ?, ?, ?, ?)")
          .run(at, r.storeId, l.productId, l.qty, inv.qty, `${id} ${why.toLowerCase()}`, id).lastInsertRowid);
        events.push({ type: "inventory", inventory: inventory(inv), movement: this.getMovement(mvId) });
        this.fireAlerts(l.productId, r.storeId, at);
      }
    });
    const res = this.getReservation(id, clientId);
    events.forEach(this.emit);
    this.emit({ type: "reservation", reservation: { ...res, mine: false } });
    this.flushAlerts();
    return res;
  }

  /** Expires every open hold past its time. Called on a timer and before reservation reads. */
  expireDue() {
    const due = this.db.prepare("SELECT id FROM reservations WHERE status IN ('Reserved', 'Ready') AND expires_at IS NOT NULL AND expires_at <= ?").all(iso(this.now())) as { id: string }[];
    const expired: string[] = [];
    for (const { id } of due) {
      try {
        this.releaseReservation(id, "Expired");
        expired.push(id);
      } catch (e) {
        if (!(e instanceof ApiError)) throw e; // already released by someone else
      }
    }
    return expired;
  }

  /**
   * Deletes data that is no longer needed, in one transaction: idempotency keys older than 24 h
   * (a retry after that is a new request), stock movements older than 90 days, and cancelled or
   * expired reservations (with their items) closed more than 30 days ago. Open and completed
   * reservations are kept. Returns how many rows went from each table.
   */
  cleanup() {
    const now = this.now();
    const before = (days: number) => iso(now - days * 86_400_000);
    return tx(this.db, () => {
      const run = (sql: string, ...args: string[]) => Number(this.db.prepare(sql).run(...args).changes);
      const closed = "SELECT id FROM reservations WHERE status IN ('Cancelled', 'Expired') AND updated_at < ?";
      const idempotencyKeys = run("DELETE FROM idempotency_keys WHERE created_at < ?", before(1));
      const movements = run("DELETE FROM movements WHERE at < ?", before(90));
      const reservationItems = run(`DELETE FROM reservation_items WHERE reservation_id IN (${closed})`, before(30));
      const reservations = run("DELETE FROM reservations WHERE status IN ('Cancelled', 'Expired') AND updated_at < ?", before(30));
      return { idempotencyKeys, movements, reservations, reservationItems };
    });
  }

  /* ---------- notifications (back-in-stock alerts) ---------- */

  private pendingAlerts: { clientId: string; notification: Notification }[] = [];

  /** Inside a stock-increasing transaction: marks waiting alerts for this product as notified. */
  private fireAlerts(productId: string, storeId: string, at: string) {
    const rows = this.db.prepare("SELECT * FROM notifications WHERE product_id = ? AND notified_at IS NULL").all(productId) as unknown as NotificationRow[];
    if (!rows.length) return;
    this.db.prepare("UPDATE notifications SET notified_at = ?, notified_store_id = ? WHERE product_id = ? AND notified_at IS NULL").run(at, storeId, productId);
    for (const r of rows) this.pendingAlerts.push({ clientId: r.client_id, notification: notification({ ...r, notified_at: at, notified_store_id: storeId }) });
  }

  private flushAlerts() {
    const list = this.pendingAlerts;
    this.pendingAlerts = [];
    for (const a of list) this.emit({ type: "notification", ...a });
  }

  listNotifications(clientId: string) {
    return (this.db.prepare("SELECT * FROM notifications WHERE client_id = ? ORDER BY created_at DESC").all(clientId) as unknown as NotificationRow[]).map(notification);
  }

  subscribe(clientId: string, productId: string) {
    this.getProduct(productId);
    this.db.prepare("INSERT OR IGNORE INTO notifications (client_id, product_id, type, created_at) VALUES (?, ?, 'back_in_stock', ?)").run(clientId, productId, iso(this.now()));
    const row = this.db.prepare("SELECT * FROM notifications WHERE client_id = ? AND product_id = ? AND type = 'back_in_stock'").get(clientId, productId) as unknown as NotificationRow;
    // Already in stock somewhere? Then it's notified straight away.
    const inStock = this.db.prepare("SELECT store_id FROM inventory WHERE product_id = ? AND qty > 0 LIMIT 1").get(productId) as { store_id: string } | undefined;
    if (inStock && !row.notified_at) {
      const at = iso(this.now());
      this.db.prepare("UPDATE notifications SET notified_at = ?, notified_store_id = ? WHERE id = ?").run(at, inStock.store_id, row.id);
      return notification({ ...row, notified_at: at, notified_store_id: inStock.store_id });
    }
    return notification(row);
  }

  unsubscribe(clientId: string, id: number) {
    const res = this.db.prepare("DELETE FROM notifications WHERE id = ? AND client_id = ?").run(id, clientId);
    if (res.changes === 0) throw notFound("Notification", String(id));
  }

  /* ---------- analytics ---------- */

  /** The current database as the shared logic module's data shape, for analytics. */
  snapshot(days = 8): DemoData {
    const inv = this.listInventory();
    const inventoryMap: Record<string, number> = {};
    const updatedAt: Record<string, string> = {};
    for (const r of inv) {
      inventoryMap[`${r.store_id}:${r.product_id}`] = r.qty;
      updatedAt[`${r.store_id}:${r.product_id}`] = r.updated_at;
    }
    return {
      version: 2,
      inventory: inventoryMap,
      updatedAt,
      orders: this.listReservations({ limit: 1000 }),
      movements: this.listMovements({ days, limit: 5000 }),
      alerts: [],
      localityId: "sec44",
    };
  }

  meta(key: string) {
    return (this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }
}
