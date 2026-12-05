/**
 * What a caller may see of a reservation. The shopper who made it (same X-Client-Id) and a
 * signed-in retailer or admin for its store get everything; anyone else gets a public view with
 * the customer's name shortened and the pickup code hidden. The browser's client id is never
 * returned to anyone.
 */
import type { User } from "./auth.ts";
import type { Reservation } from "./services.ts";

export type ReservationView = Reservation & { redacted: boolean };

/** "Riya Sharma" → "R***". */
export function maskName(name: string): string {
  const first = [...name.trim()][0];
  return first ? `${first.toUpperCase()}***` : "***";
}

export const HIDDEN_PICKUP_CODE = "SP-****";

/** True for the reservation's own shopper, an admin, or a retailer of its store. */
export function canSeeDetails(r: { storeId: string; mine: boolean }, user: User | null): boolean {
  return r.mine || (user !== null && (user.role === "admin" || user.storeId === r.storeId));
}

export function forViewer(r: Reservation, user: User | null): ReservationView {
  if (canSeeDetails(r, user)) return { ...r, redacted: false };
  return { ...r, customer: maskName(r.customer), pickupCode: HIDDEN_PICKUP_CODE, redacted: true };
}
