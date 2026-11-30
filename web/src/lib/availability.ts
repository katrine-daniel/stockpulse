import { PRODUCTS } from "../data/products.ts";
import { STORES } from "../data/stores.ts";
import { invKey } from "../data/seed.ts";
import type { DemoData } from "../state/DemoStore.tsx";
import type { Locality, Product, Store } from "../data/types.ts";
import { distanceKm } from "./format.ts";

export interface StoreAvailability {
  store: Store;
  qty: number;
  distance: number;
  updatedAt: string;
}

/** Every store's stock for a product, nearest first. */
export function availabilityFor(productId: string, data: DemoData, from: Locality): StoreAvailability[] {
  return STORES.map((store) => {
    const k = invKey(store.id, productId);
    return { store, qty: data.inventory[k] ?? 0, distance: distanceKm(from, store), updatedAt: data.updatedAt[k] };
  }).sort((a, b) => a.distance - b.distance);
}

export function nearestInStock(productId: string, data: DemoData, from: Locality) {
  return availabilityFor(productId, data, from).find((a) => a.qty > 0);
}

/** Same-category products that are in stock nearby, closest in price first. */
export function alternativesFor(product: Product, data: DemoData, from: Locality, limit = 4) {
  return PRODUCTS.filter((p) => p.id !== product.id && p.category === product.category)
    .map((p) => ({ product: p, nearest: nearestInStock(p.id, data, from) }))
    .filter((x) => x.nearest)
    .sort((a, b) => Math.abs(a.product.price - product.price) - Math.abs(b.product.price - product.price))
    .slice(0, limit);
}
