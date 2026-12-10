/**
 * Data access and business rules. Every function reads or writes the database; nothing here
 * returns canned data. Writes that touch stock run inside one transaction. The SQL runs unchanged
 * on SQLite and PostgreSQL (see src/db/types.ts).
 */
import { createHash, randomBytes } from "node:crypto";
import { isUniqueViolation, type Database } from "./db/index.ts";
import { ApiError, badRequest, conflict, notFound } from "./errors.ts";
import { didYouMean, queryWords, rankProducts } from "../web/src/state/search.ts";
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

type Alert = { clientId: string; notification: Notification };

export class Services {
  readonly db: Database;
  readonly now: () => number;
  readonly holdMinutes: number;
  readonly emit: (e: ChangeEvent) => void;

  constructor(db: Database, opts: { now?: () => number; holdMinutes?: number; emit?: (e: ChangeEvent) => void } = {}) {
    this.db = db;
    this.now = opts.now ?? Date.now;
    this.holdMinutes = opts.holdMinutes ?? 120;
    this.emit = opts.emit ?? (() => {});
  }

  /* ---------- catalogue ---------- */

  listProducts(category?: string): Promise<ProductRow[]> {
    return category
      ? this.db.all<ProductRow>("SELECT * FROM products WHERE category = ? ORDER BY id", category)
      : this.db.all<ProductRow>("SELECT * FROM products ORDER BY id");
  }

  async getProduct(id: string): Promise<ProductRow> {
    const row = await this.db.get<ProductRow>("SELECT * FROM products WHERE id = ?", id);
    if (!row) throw notFound("Product", id);
    return row;
  }

  listStores(): Promise<StoreRow[]> {
    return this.db.all<StoreRow>("SELECT * FROM stores ORDER BY id");
  }

  async getStore(id: string): Promise<StoreRow> {
    const row = await this.db.get<StoreRow>("SELECT * FROM stores WHERE id = ?", id);
    if (!row) throw notFound("Store", id);
    return row;
  }

  /**
   * Product search with the shared rules in web/src/state/search.ts (aliases such as doodh → milk,
   * one-letter typo tolerance, relevance), so the API and the offline demo find the same products.
   * The catalogue is small, so matching runs on the rows of the chosen category in memory.
   */
  async search(q: { q?: string; category?: string; inStock?: boolean; lat?: number; lng?: number; sort?: string; limit?: number }) {
    const text = q.q ?? "";
    const rows = await this.listProducts(q.category);
    const stores = await this.listStores();
    const inv = await this.db.all<{ store_id: string; product_id: string; qty: number; updated_at: string }>("SELECT store_id, product_id, qty, updated_at FROM inventory WHERE qty > 0");
    const byProduct = new Map<string, typeof inv>();
    for (const r of inv) byProduct.set(r.product_id, [...(byProduct.get(r.product_id) ?? []), r]);
    const here = q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null;

    let results = rankProducts(rows, text).map(({ product: p, match }) => {
      const stock = (byProduct.get(p.id) ?? []).map((r) => {
        const s = stores.find((x) => x.id === r.store_id)!;
        return { storeId: r.store_id, qty: r.qty, updatedAt: r.updated_at, distanceKm: here ? distanceKm(here, s) : null };
      });
      stock.sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0));
      const how = match.alias || match.typo ? { ...(match.alias && { alias: match.alias }), ...(match.typo && { typo: match.typo }) } : null;
      return { product: product(p), nearest: stock[0] ?? null, storesInStock: stock.length, totalQty: stock.reduce((n, s) => n + s.qty, 0), match: how, relevance: match.score };
    });
    if (q.inStock) results = results.filter((r) => r.storesInStock > 0);
    const sort = q.sort ?? (queryWords(text).length ? "relevance" : "nearest");
    results.sort((a, b) => {
      if (sort === "price-asc") return a.product.price - b.product.price;
      if (sort === "price-desc") return b.product.price - a.product.price;
      if (sort === "name") return a.product.name.localeCompare(b.product.name);
      if (sort === "relevance" && a.relevance !== b.relevance) return a.relevance - b.relevance;
      return (a.nearest?.distanceKm ?? (a.nearest ? 0 : 999)) - (b.nearest?.distanceKm ?? (b.nearest ? 0 : 999)) || a.product.name.localeCompare(b.product.name);
    });
    // "Did you mean …?" only when the words themselves found nothing (not when a filter hid the hits).
    const suggestion = results.length === 0 ? didYouMean(text, rows) : null;
    return { results: results.slice(0, q.limit ?? 50).map(({ relevance: _r, ...rest }) => rest), didYouMean: suggestion };
  }

  /* ---------- inventory ---------- */

  async listInventory(filter: { productId?: string; storeId?: string } = {}): Promise<InventoryRow[]> {
    if (filter.productId) await this.getProduct(filter.productId);
    if (filter.storeId) await this.getStore(filter.storeId);
    const where: string[] = [];
    const args: string[] = [];
    if (filter.productId) { where.push("product_id = ?"); args.push(filter.productId); }
    if (filter.storeId) { where.push("store_id = ?"); args.push(filter.storeId); }
    return this.db.all<InventoryRow>(`SELECT * FROM inventory ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY store_id, product_id`, ...args);
  }

  async getInventory(id: number): Promise<InventoryRow> {
    const row = await this.db.get<InventoryRow>("SELECT * FROM inventory WHERE id = ?", id);
    if (!row) throw notFound("Inventory record", String(id));
    return row;
  }

  /**
   * Sets a count (`qty`) or applies a change (`delta`, e.g. +20 for a restock). With
   * `expectedVersion`, the update only applies if nobody changed the row since it was read.
   */
  async updateInventory(id: number, body: { qty?: number; delta?: number; reason?: "restock" | "adjustment" | "sale"; note?: string; expectedVersion?: number }) {
    if ((body.qty === undefined) === (body.delta === undefined)) throw badRequest("invalid_body", 'Send exactly one of "qty" (new count) or "delta" (change).');
    const at = iso(this.now());
    const { row, mv, alerts } = await this.db.transaction(async () => {
      const before = await this.getInventory(id);
      if (body.expectedVersion !== undefined && body.expectedVersion !== before.version) {
        throw conflict("version_conflict", "This stock count changed since you loaded it. Reload and try again.", { currentVersion: before.version, currentQty: before.qty });
      }
      const target = body.qty ?? before.qty + body.delta!;
      if (target < 0) throw conflict("insufficient_stock", `Only ${before.qty} in stock; can't remove ${-body.delta!}.`, { available: before.qty });
      const delta = target - before.qty;
      const type: MovementType = body.reason ?? (body.qty !== undefined ? "adjustment" : delta >= 0 ? "restock" : "sale");
      // Conditional update: guards against a concurrent change between the read and the write.
      const res = await this.db.run("UPDATE inventory SET qty = ?, version = version + 1, updated_at = ? WHERE id = ? AND version = ?", target, at, id, before.version);
      if (res.changes === 0) throw conflict("version_conflict", "This stock count changed while saving. Try again.");
      const mv = await this.addMovement(at, before.store_id, before.product_id, type, delta, target, body.note?.trim() || (type === "restock" ? "Restock" : type === "adjustment" ? "Manual count" : null), null);
      const alerts = target > 0 ? await this.fireAlerts(before.product_id, before.store_id, at) : [];
      return { row: await this.getInventory(id), mv, alerts };
    });
    this.emit({ type: "inventory", inventory: inventory(row), movement: mv });
    this.sendAlerts(alerts);
    return { inventory: inventory(row), movement: mv };
  }

  /** Records a stock movement and returns it. */
  private async addMovement(at: string, storeId: string, productId: string, type: MovementType, delta: number, qtyAfter: number, note: string | null, reservationId: string | null) {
    const { rows } = await this.db.run<MovementRow>(
      "INSERT INTO movements (at, store_id, product_id, type, delta, qty_after, note, reservation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *",
      at, storeId, productId, type, delta, qtyAfter, note, reservationId,
    );
    return movement(rows[0]);
  }

  async listMovements(filter: { productId?: string; storeId?: string; days?: number; limit?: number }) {
    const where = ["at >= ?"];
    const args: (string | number)[] = [iso(this.now() - (filter.days ?? 7) * 86_400_000)];
    if (filter.productId) { where.push("product_id = ?"); args.push(filter.productId); }
    if (filter.storeId) { where.push("store_id = ?"); args.push(filter.storeId); }
    args.push(filter.limit ?? 1000);
    return (await this.db.all<MovementRow>(`SELECT * FROM movements WHERE ${where.join(" AND ")} ORDER BY at DESC, id DESC LIMIT ?`, ...args)).map(movement);
  }

  /* ---------- reservations ---------- */

  private async reservationFrom(r: ReservationRow, clientId?: string): Promise<Reservation> {
    const items = await this.db.all<{ product_id: string; qty: number; price: number }>("SELECT product_id, qty, price FROM reservation_items WHERE reservation_id = ? ORDER BY product_id", r.id);
    const lines = items.map((i) => ({ productId: i.product_id, qty: i.qty, price: i.price }));
    return {
      id: r.id, pickupCode: r.pickup_code, storeId: r.store_id, customer: r.customer, items: lines, status: r.status, channel: r.channel,
      mine: Boolean(clientId && r.client_id === clientId), pickupSlot: r.pickup_slot ?? undefined, createdAt: r.created_at,
      expiresAt: r.expires_at ?? undefined, total: lines.reduce((n, l) => n + l.qty * l.price, 0), sample: r.is_sample === 1,
    };
  }

  async getReservation(id: string, clientId?: string): Promise<Reservation> {
    const row = await this.db.get<ReservationRow>("SELECT * FROM reservations WHERE id = ?", id);
    if (!row) throw notFound("Reservation", id);
    return this.reservationFrom(row, clientId);
  }

  async listReservations(f: { clientId?: string; mineOnly?: boolean; storeId?: string; status?: string; limit?: number }) {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (f.mineOnly) { where.push("client_id = ?"); args.push(f.clientId ?? "-"); }
    if (f.storeId) { where.push("store_id = ?"); args.push(f.storeId); }
    if (f.status === "open") where.push("status IN ('Reserved', 'Ready')");
    else if (f.status) { where.push("status = ?"); args.push(f.status); }
    args.push(f.limit ?? 200);
    const rows = await this.db.all<ReservationRow>(`SELECT * FROM reservations ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC, id LIMIT ?`, ...args);
    return Promise.all(rows.map((r) => this.reservationFrom(r, f.clientId)));
  }

  /**
   * Creates a pickup reservation. Never oversells: each line is a conditional
   * `UPDATE ... WHERE qty >= ?` inside one transaction, so the whole reservation either takes all
   * its units or none (on PostgreSQL the row lock makes concurrent requests wait their turn). The
   * Idempotency-Key makes retries return the first answer instead of reserving twice.
   */
  async createReservation(input: { storeId: string; items: { productId: string; qty: number }[]; customer?: string; pickupSlot?: string }, key: string, clientId?: string): Promise<{ status: number; body: unknown; replayed: boolean }> {
    const hash = createHash("sha256").update(JSON.stringify({ ...input, clientId: clientId ?? null })).digest("hex");
    const seen = await this.replay(key, hash, clientId);
    if (seen) return seen;

    const merged = new Map<string, number>();
    for (const it of input.items) merged.set(it.productId, (merged.get(it.productId) ?? 0) + it.qty);
    for (const [, q] of merged) if (q > 5) throw badRequest("too_many_units", "At most 5 units of a product per reservation.");
    // Rows are locked in product order, so two multi-item reservations can't deadlock each other.
    const wanted = [...merged].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

    const now = this.now();
    const at = iso(now);
    let result: { status: number; body: { data: Reservation }; events: ChangeEvent[] };
    try {
      result = await this.db.transaction(async () => {
        await this.getStore(input.storeId);
        const id = `ORD-${randomBytes(4).toString("hex").toUpperCase()}`;
        const code = `SP-${1000 + (randomBytes(2).readUInt16BE() % 9000)}`;
        const lines: { productId: string; qty: number; price: number }[] = [];
        const events: ChangeEvent[] = [];
        for (const [productId, qty] of wanted) {
          const p = await this.db.get<{ price: number }>("SELECT price FROM products WHERE id = ?", productId);
          if (!p) throw notFound("Product", productId);
          const taken = await this.db.run("UPDATE inventory SET qty = qty - ?, version = version + 1, updated_at = ? WHERE store_id = ? AND product_id = ? AND qty >= ?", qty, at, input.storeId, productId, qty);
          if (taken.changes === 0) {
            const row = await this.db.get<{ qty: number }>("SELECT qty FROM inventory WHERE store_id = ? AND product_id = ?", input.storeId, productId);
            throw new ApiError(409, "insufficient_stock", `Only ${row?.qty ?? 0} left of ${productId} at ${input.storeId}.`, { productId, requested: qty, available: row?.qty ?? 0 });
          }
          lines.push({ productId, qty, price: p.price });
        }
        await this.db.run(
          `INSERT INTO reservations (id, pickup_code, store_id, customer, client_id, channel, status, pickup_slot, created_at, expires_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'Pickup', 'Reserved', ?, ?, ?, ?)`,
          id, code, input.storeId, (input.customer ?? "").trim().slice(0, 40) || "Guest", clientId ?? null, input.pickupSlot?.trim() || null, at, iso(now + this.holdMinutes * 60_000), at,
        );
        for (const l of lines) {
          await this.db.run("INSERT INTO reservation_items (reservation_id, product_id, qty, price) VALUES (?, ?, ?, ?)", id, l.productId, l.qty, l.price);
          const inv = (await this.db.get<InventoryRow>("SELECT * FROM inventory WHERE store_id = ? AND product_id = ?", input.storeId, l.productId))!;
          const mv = await this.addMovement(at, input.storeId, l.productId, "reservation", -l.qty, inv.qty, `${id} · pickup hold`, id);
          events.push({ type: "inventory", inventory: inventory(inv), movement: mv });
        }
        const reservation = await this.getReservation(id, clientId);
        const body = { data: reservation };
        // Unique key: a second request with the same key fails here (and rolls back) instead of reserving twice.
        await this.db.run("INSERT INTO idempotency_keys (key, request_hash, status_code, response_json, created_at) VALUES (?, ?, ?, ?, ?)", key, hash, 201, JSON.stringify(body), at);
        events.push({ type: "reservation", reservation: { ...reservation, mine: false } });
        return { status: 201, body, events };
      });
    } catch (err) {
      // The same key sent twice at the same time: the other request saved its answer first.
      if (isUniqueViolation(err)) {
        const again = await this.replay(key, hash, clientId);
        if (again) return again;
      }
      throw err;
    }

    result.events.forEach(this.emit);
    return { status: result.status, body: result.body, replayed: false };
  }

  /** The saved answer for an Idempotency-Key, or null if the key is new. */
  private async replay(key: string, hash: string, clientId?: string) {
    const seen = await this.db.get<{ request_hash: string; status_code: number; response_json: string }>("SELECT request_hash, status_code, response_json FROM idempotency_keys WHERE key = ?", key);
    if (!seen) return null;
    if (seen.request_hash !== hash) throw new ApiError(422, "idempotency_key_reused", "This Idempotency-Key was already used for a different request.");
    const body = JSON.parse(seen.response_json);
    // Replays show the reservation as it is now (it may have been cancelled since).
    if (seen.status_code === 201 && body?.data?.id) body.data = await this.getReservation(body.data.id, clientId);
    return { status: seen.status_code, body, replayed: true };
  }

  /** Records a failed attempt under its key, so retrying the same request gets the same answer. */
  async rememberFailure(key: string, input: unknown, clientId: string | undefined, err: ApiError) {
    const hash = createHash("sha256").update(JSON.stringify({ ...(input as object), clientId: clientId ?? null })).digest("hex");
    const body = { error: { code: err.code, message: err.message, details: err.details } };
    await this.db.run(
      "INSERT INTO idempotency_keys (key, request_hash, status_code, response_json, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
      key, hash, err.status, JSON.stringify(body), iso(this.now()),
    );
  }

  /** Moves an open reservation to Ready or Completed (retailer actions). */
  async setReservationStatus(id: string, status: "Ready" | "Completed", clientId?: string) {
    const at = iso(this.now());
    await this.db.transaction(async () => {
      const r = await this.getReservation(id);
      const from = status === "Ready" ? ["Reserved"] : ["Reserved", "Ready"];
      if (!from.includes(r.status)) throw conflict("invalid_transition", `A ${r.status.toLowerCase()} reservation can't be marked ${status.toLowerCase()}.`);
      // Guarded on the status just read, so a concurrent cancel or expiry wins cleanly.
      const changed = await this.db.run(
        `UPDATE reservations SET status = ?, updated_at = ?${status === "Completed" ? ", expires_at = NULL" : ""} WHERE id = ? AND status = ?`,
        status, at, id, r.status,
      );
      if (changed.changes === 0) throw conflict("invalid_transition", "This reservation changed while saving. Reload and try again.");
    });
    const res = await this.getReservation(id, clientId);
    this.emit({ type: "reservation", reservation: { ...res, mine: false } });
    return res;
  }

  /** Cancels (or expires) an open reservation and puts its units back on the shelf. */
  async releaseReservation(id: string, why: "Cancelled" | "Expired", clientId?: string) {
    const at = iso(this.now());
    const { events, alerts } = await this.db.transaction(async () => {
      const events: ChangeEvent[] = [];
      const alerts: Alert[] = [];
      const r = await this.getReservation(id);
      if (r.status !== "Reserved" && r.status !== "Ready") {
        throw conflict("not_cancellable", `This reservation is already ${r.status.toLowerCase()}.`, { status: r.status });
      }
      // Status change first, guarded on the old status, so a release can only happen once
      // (on PostgreSQL a second release waits for the row lock, then changes nothing).
      const changed = await this.db.run("UPDATE reservations SET status = ?, updated_at = ? WHERE id = ? AND status IN ('Reserved', 'Ready')", why, at, id);
      if (changed.changes === 0) throw conflict("not_cancellable", "This reservation changed while cancelling. Reload and try again.");
      for (const l of r.items) {
        await this.db.run("UPDATE inventory SET qty = qty + ?, version = version + 1, updated_at = ? WHERE store_id = ? AND product_id = ?", l.qty, at, r.storeId, l.productId);
        const inv = (await this.db.get<InventoryRow>("SELECT * FROM inventory WHERE store_id = ? AND product_id = ?", r.storeId, l.productId))!;
        const mv = await this.addMovement(at, r.storeId, l.productId, "release", l.qty, inv.qty, `${id} ${why.toLowerCase()}`, id);
        events.push({ type: "inventory", inventory: inventory(inv), movement: mv });
        alerts.push(...(await this.fireAlerts(l.productId, r.storeId, at)));
      }
      return { events, alerts };
    });
    const res = await this.getReservation(id, clientId);
    events.forEach(this.emit);
    this.emit({ type: "reservation", reservation: { ...res, mine: false } });
    this.sendAlerts(alerts);
    return res;
  }

  /** Expires every open hold past its time. Called on a timer and before reservation reads. */
  async expireDue() {
    const due = await this.db.all<{ id: string }>("SELECT id FROM reservations WHERE status IN ('Reserved', 'Ready') AND expires_at IS NOT NULL AND expires_at <= ?", iso(this.now()));
    const expired: string[] = [];
    for (const { id } of due) {
      try {
        await this.releaseReservation(id, "Expired");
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
    return this.db.transaction(async () => {
      const run = async (sql: string, ...args: string[]) => (await this.db.run(sql, ...args)).changes;
      const closed = "SELECT id FROM reservations WHERE status IN ('Cancelled', 'Expired') AND updated_at < ?";
      const idempotencyKeys = await run("DELETE FROM idempotency_keys WHERE created_at < ?", before(1));
      const movements = await run("DELETE FROM movements WHERE at < ?", before(90));
      const reservationItems = await run(`DELETE FROM reservation_items WHERE reservation_id IN (${closed})`, before(30));
      const reservations = await run("DELETE FROM reservations WHERE status IN ('Cancelled', 'Expired') AND updated_at < ?", before(30));
      return { idempotencyKeys, movements, reservations, reservationItems };
    });
  }

  /* ---------- notifications (back-in-stock alerts) ---------- */

  /** Inside a stock-increasing transaction: marks waiting alerts for this product as notified and returns them (sent after commit). */
  private async fireAlerts(productId: string, storeId: string, at: string): Promise<Alert[]> {
    const rows = await this.db.run<NotificationRow>("UPDATE notifications SET notified_at = ?, notified_store_id = ? WHERE product_id = ? AND notified_at IS NULL RETURNING *", at, storeId, productId);
    return rows.rows.map((r) => ({ clientId: r.client_id, notification: notification(r) }));
  }

  private sendAlerts(alerts: Alert[]) {
    for (const a of alerts) this.emit({ type: "notification", ...a });
  }

  async listNotifications(clientId: string) {
    return (await this.db.all<NotificationRow>("SELECT * FROM notifications WHERE client_id = ? ORDER BY created_at DESC, id DESC", clientId)).map(notification);
  }

  async subscribe(clientId: string, productId: string) {
    await this.getProduct(productId);
    await this.db.run("INSERT INTO notifications (client_id, product_id, type, created_at) VALUES (?, ?, 'back_in_stock', ?) ON CONFLICT DO NOTHING", clientId, productId, iso(this.now()));
    const row = (await this.db.get<NotificationRow>("SELECT * FROM notifications WHERE client_id = ? AND product_id = ? AND type = 'back_in_stock'", clientId, productId))!;
    // Already in stock somewhere? Then it's notified straight away.
    const inStock = await this.db.get<{ store_id: string }>("SELECT store_id FROM inventory WHERE product_id = ? AND qty > 0 ORDER BY store_id LIMIT 1", productId);
    if (inStock && !row.notified_at) {
      const at = iso(this.now());
      await this.db.run("UPDATE notifications SET notified_at = ?, notified_store_id = ? WHERE id = ?", at, inStock.store_id, row.id);
      return notification({ ...row, notified_at: at, notified_store_id: inStock.store_id });
    }
    return notification(row);
  }

  async unsubscribe(clientId: string, id: number) {
    const res = await this.db.run("DELETE FROM notifications WHERE id = ? AND client_id = ?", id, clientId);
    if (res.changes === 0) throw notFound("Notification", String(id));
  }

  /* ---------- analytics ---------- */

  /** The current database as the shared logic module's data shape, for analytics. */
  async snapshot(days = 8): Promise<DemoData> {
    const inv = await this.listInventory();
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
      orders: await this.listReservations({ limit: 1000 }),
      movements: await this.listMovements({ days, limit: 5000 }),
      alerts: [],
      localityId: "sec44",
    };
  }

  async meta(key: string) {
    return (await this.db.get<{ value: string }>("SELECT value FROM meta WHERE key = ?", key))?.value ?? null;
  }
}
