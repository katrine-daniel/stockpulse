/**
 * Retailer sign-in: password hashing, signed tokens and the demo accounts.
 * Only node:crypto is used, so there is no extra dependency to audit.
 */
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { Database } from "./db/index.ts";
import { ApiError } from "./errors.ts";

export type Role = "admin" | "retailer";

export interface User {
  id: number;
  email: string;
  role: Role;
  /** The one store a retailer manages; null for an admin (all stores). */
  storeId: string | null;
}

interface UserRow {
  id: number;
  email: string;
  password_hash: string;
  role: Role;
  store_id: string | null;
  created_at: string;
}

/* ---------- passwords ---------- */

// scrypt cost settings (Node's defaults: N=2^14, r=8, p=1). Stored with each hash so they can change later.
const N = 16_384;
const R = 8;
const P = 1;
const KEY_LEN = 64;

/** Hashes a password with scrypt and a fresh random salt: `scrypt$N$r$p$salt$hash` (base64url). */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password.normalize("NFKC"), salt, KEY_LEN, { N, r: R, p: P });
  return ["scrypt", N, R, P, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

/** Checks a password against a stored hash in constant time. False for any malformed hash. */
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, n, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  try {
    const actual = scryptSync(password.normalize("NFKC"), Buffer.from(salt, "base64url"), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// Compared against when the email is unknown, so a wrong email and a wrong password take the same time.
let dummyHash: string | null = null;

/* ---------- tokens ---------- */

interface TokenPayload {
  sub: number;
  email: string;
  role: Role;
  storeId: string | null;
  /** Expiry, seconds since the epoch. */
  exp: number;
}

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");

export const unauthorized = (message = "Sign in to do this.") => new ApiError(401, "unauthorized", message);
export const forbidden = (message: string) => new ApiError(403, "forbidden", message);

export interface AuthOptions {
  /** HMAC secret for tokens. */
  secret: string;
  ttlMinutes: number;
  now?: () => number;
}

export class Auth {
  readonly db: Database;
  readonly ttlMinutes: number;
  private readonly secret: string;
  private readonly now: () => number;

  constructor(db: Database, opts: AuthOptions) {
    if (opts.secret.length < 16) throw new Error("The auth secret must be at least 16 characters.");
    this.db = db;
    this.secret = opts.secret;
    this.ttlMinutes = opts.ttlMinutes;
    this.now = opts.now ?? Date.now;
  }

  private sign(body: string) {
    return createHmac("sha256", this.secret).update(body).digest();
  }

  /** `payload.signature`, both base64url. The payload is readable but can't be changed without the secret. */
  issue(user: User): { token: string; expiresAt: string } {
    const exp = Math.floor(this.now() / 1000) + this.ttlMinutes * 60;
    const payload: TokenPayload = { sub: user.id, email: user.email, role: user.role, storeId: user.storeId, exp };
    const body = b64(JSON.stringify(payload));
    return { token: `${body}.${b64(this.sign(body))}`, expiresAt: new Date(exp * 1000).toISOString() };
  }

  /** Returns the signed-in user, or throws 401 for a missing, tampered or expired token. */
  async verify(token: string | undefined): Promise<User> {
    if (!token) throw unauthorized();
    const [body, sig, extra] = token.split(".");
    if (!body || !sig || extra !== undefined) throw unauthorized("Your sign-in is not valid. Please sign in again.");
    const given = Buffer.from(sig, "base64url");
    const expected = this.sign(body);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized("Your sign-in is not valid. Please sign in again.");
    let payload: TokenPayload;
    try {
      payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    } catch {
      throw unauthorized("Your sign-in is not valid. Please sign in again.");
    }
    if (typeof payload.exp !== "number" || payload.exp * 1000 <= this.now()) throw unauthorized("Your sign-in has expired. Please sign in again.");
    // The account must still exist with the same role and store (e.g. not deleted since sign-in).
    if (!Number.isInteger(payload.sub)) throw unauthorized("Your sign-in is not valid. Please sign in again.");
    const row = await this.db.get<UserRow>("SELECT * FROM users WHERE id = ?", payload.sub);
    if (!row || row.role !== payload.role || row.store_id !== payload.storeId) throw unauthorized("Your account changed. Please sign in again.");
    return toUser(row);
  }

  /** Email + password → token. Any failure is the same generic 401, so it doesn't reveal which accounts exist. */
  async login(email: string, password: string) {
    const row = await this.db.get<UserRow>("SELECT * FROM users WHERE email = ?", email.trim().toLowerCase());
    dummyHash ??= hashPassword(randomBytes(12).toString("hex"));
    const ok = verifyPassword(password, row?.password_hash ?? dummyHash);
    if (!ok || !row) throw new ApiError(401, "invalid_credentials", "Email or password is incorrect.");
    const user = toUser(row);
    return { user, ...this.issue(user) };
  }
}

/** Throws 403 unless the user may manage this store: admins manage all, retailers only their own. */
export function assertStoreAccess(user: User, storeId: string) {
  if (user.role === "admin") return;
  if (user.storeId !== storeId) throw forbidden(`This account manages store ${user.storeId ?? "–"} only, not ${storeId}.`);
}

/** Reads `Authorization: Bearer <token>`. */
export function bearer(header: string | string[] | undefined): string | undefined {
  if (typeof header !== "string") return undefined;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return m?.[1];
}

const toUser = (r: UserRow): User => ({ id: r.id, email: r.email, role: r.role, storeId: r.store_id });

/* ---------- demo accounts ---------- */

export const DEMO_ADMIN_EMAIL = "admin@stockpulse.demo";
export const demoRetailerEmail = (storeId: string) => `retailer.${storeId}@stockpulse.demo`;

/**
 * Creates the demo accounts (sample data): one admin for all stores and one retailer per store.
 * Idempotent: existing accounts are kept, and only re-hashed if the demo password changed.
 */
export async function seedDemoUsers(db: Database, password: string, now = Date.now()) {
  const storeIds = (await db.all<{ id: string }>("SELECT id FROM stores ORDER BY id")).map((s) => s.id);
  const accounts: { email: string; role: Role; storeId: string | null }[] = [
    { email: DEMO_ADMIN_EMAIL, role: "admin", storeId: null },
    ...storeIds.map((id) => ({ email: demoRetailerEmail(id), role: "retailer" as const, storeId: id })),
  ];
  let created = 0;
  let updated = 0;
  await db.transaction(async () => {
    for (const a of accounts) {
      const row = await db.get<{ password_hash: string }>("SELECT password_hash FROM users WHERE email = ?", a.email);
      if (!row) {
        // ON CONFLICT: two servers starting at once against the same database create each account once.
        const res = await db.run("INSERT INTO users (email, password_hash, role, store_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
          a.email, hashPassword(password), a.role, a.storeId, new Date(now).toISOString());
        created += res.changes;
      } else if (!verifyPassword(password, row.password_hash)) {
        await db.run("UPDATE users SET password_hash = ? WHERE email = ?", hashPassword(password), a.email);
        updated++;
      }
    }
  });
  return { accounts: accounts.length, created, updated };
}
