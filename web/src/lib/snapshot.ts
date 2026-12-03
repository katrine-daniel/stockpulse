/**
 * Turns the API's list responses into the app's data shape. Used for the first load and for
 * resyncing after the live connection drops. Pure, so it's unit-tested in test/web-logic.test.ts.
 */
import { invKey } from "../data/seed.ts";
import type { Movement, Order, StockAlert } from "../data/types.ts";
import type { DemoData } from "../state/logic.ts";

export interface InventoryDto { id: number; storeId: string; productId: string; qty: number; version: number; updatedAt: string }
export interface MovementDto extends Movement { reservationId?: string }
export interface NotificationDto { id: number; productId: string; createdAt: string; notifiedAt?: string; notifiedStoreId?: string }

export const toAlert = (n: NotificationDto): StockAlert => ({ id: n.id, productId: n.productId, createdAt: n.createdAt, notifiedAt: n.notifiedAt, notifiedStoreId: n.notifiedStoreId });

export interface ApiSnapshot {
  inventory: InventoryDto[];
  orders: Order[];
  movements: MovementDto[];
  alerts: NotificationDto[];
}

/**
 * Builds app data from a full API snapshot. The server is the source of truth, so its values
 * replace whatever the browser had; only the chosen locality (a browser preference) is kept.
 * Also returns the inventory row ids the app needs for PATCH /api/inventory/:id.
 */
export function fromApiSnapshot(s: ApiSnapshot, localityId: string): { data: DemoData; inventoryIds: Map<string, number> } {
  const inventory: Record<string, number> = {};
  const updatedAt: Record<string, string> = {};
  const inventoryIds = new Map<string, number>();
  for (const r of s.inventory) {
    const k = invKey(r.storeId, r.productId);
    inventory[k] = r.qty;
    updatedAt[k] = r.updatedAt;
    inventoryIds.set(k, r.id);
  }
  return {
    data: { version: 2, inventory, updatedAt, orders: s.orders, movements: s.movements, alerts: s.alerts.map(toAlert), localityId },
    inventoryIds,
  };
}
