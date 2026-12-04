/**
 * Retailer sign-in for API mode. The token lives in sessionStorage (this tab only, gone when it
 * closes) and is sent as `Authorization: Bearer …` with retailer actions. The offline demo needs no sign-in.
 */
import { useEffect, useSyncExternalStore } from "react";
import { api, setAuthHooks } from "./api.ts";
import { parseSession, type Session, type SessionUser } from "./session.ts";

const KEY = "stockpulse-session";
const listeners = new Set<() => void>();
let current: Session | null = read();
/** Why the last session ended (expired, rejected), shown on the sign-in card. */
let endedReason: string | null = null;

function read(): Session | null {
  try {
    return parseSession(sessionStorage.getItem(KEY));
  } catch {
    return null; // storage blocked
  }
}

function set(next: Session | null, reason: string | null = null) {
  current = next;
  endedReason = reason;
  try {
    if (next) sessionStorage.setItem(KEY, JSON.stringify(next));
    else sessionStorage.removeItem(KEY);
  } catch {
    /* the session still works for this page */
  }
  listeners.forEach((l) => l());
}

/** The current session, or null. Drops it once the token has expired. */
export function getSession(): Session | null {
  if (current && !(Date.parse(current.expiresAt) > Date.now())) set(null, "Your sign-in has expired. Please sign in again.");
  return current;
}

export const authHeader = (): Record<string, string> => {
  const s = getSession();
  return s ? { Authorization: `Bearer ${s.token}` } : {};
};

export async function signIn(email: string, password: string): Promise<SessionUser> {
  const r = await api<{ token: string; expiresAt: string; user: SessionUser }>("/api/auth/login", { method: "POST", body: { email, password } });
  set({ token: r.token, expiresAt: r.expiresAt, user: r.user });
  return r.user;
}

export function signOut(reason: string | null = null) {
  set(null, reason);
}

// Retailer requests send the token; a 401 means it expired or the server restarted with a new secret.
setAuthHooks({ header: authHeader, rejected: (message) => signOut(message) });

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** React hook: the signed-in user (or null) and why the last session ended. Signs out when the token expires. */
export function useSession() {
  const session = useSyncExternalStore(subscribe, () => current, () => null);
  const reason = useSyncExternalStore(subscribe, () => endedReason, () => null);
  useEffect(() => {
    if (!session) return;
    const t = setTimeout(getSession, Math.min(Math.max(Date.parse(session.expiresAt) - Date.now(), 0) + 500, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [session]);
  return { session, user: session?.user ?? null, reason };
}
