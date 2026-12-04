/**
 * Retailer sign-in session (pure helpers, no browser APIs), shared by the app and the tests.
 * The token itself is checked by the server; the browser only keeps it for this tab.
 */
export type Role = "admin" | "retailer";

export interface SessionUser {
  id: number;
  email: string;
  role: Role;
  /** The store a retailer manages; null for an admin (every store). */
  storeId: string | null;
}

export interface Session {
  token: string;
  expiresAt: string;
  user: SessionUser;
}

/** Reads a stored session; null if it's missing, malformed or already expired. */
export function parseSession(raw: string | null, now = Date.now()): Session | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<Session>;
    const u = s.user;
    if (typeof s.token !== "string" || typeof s.expiresAt !== "string" || !u || typeof u.email !== "string") return null;
    if (u.role !== "admin" && u.role !== "retailer") return null;
    if (!(Date.parse(s.expiresAt) > now)) return null;
    return { token: s.token, expiresAt: s.expiresAt, user: { id: Number(u.id), email: u.email, role: u.role, storeId: u.storeId ?? null } };
  } catch {
    return null;
  }
}

/** Store ids this user may manage, out of all of them. */
export function manageableStores(user: SessionUser, allStoreIds: string[]): string[] {
  return user.role === "admin" ? allStoreIds : allStoreIds.filter((id) => id === user.storeId);
}

/** Demo sign-in details shown on the Retailer page. Demo only: real accounts never appear in the app. */
export const DEMO_ACCOUNTS = {
  password: "stockpulse-demo",
  admin: "admin@stockpulse.demo",
  retailer: (storeId: string) => `retailer.${storeId}@stockpulse.demo`,
};
