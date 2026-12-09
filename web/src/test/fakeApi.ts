/**
 * A small in-memory stand-in for the StockPulse API, installed as `fetch` for frontend tests that
 * run the app in "Live API" mode. It answers with the same `{ data }` / `{ error }` shapes as the
 * real server, using the sample data from web/src/data. Test files that use it set
 * VITE_API_URL to API_BASE before the app is imported (vi.hoisted + vi.stubEnv).
 */
import { vi } from "vitest";
import { PRODUCTS } from "../data/products.ts";
import { STORES } from "../data/stores.ts";
import { DEMO_ACCOUNTS, type SessionUser } from "../lib/session.ts";
import { computeAnalytics, computeStockouts, freshData } from "../state/logic.ts";
import { rankProducts } from "../state/search.ts";

export const API_BASE = "http://api.test";

export interface FakeRequest { method: string; path: string; query: URLSearchParams; body: unknown; headers: Record<string, string> }
export interface FakeResponse { status: number; body?: unknown }
/** Return a response to override the default, or undefined to fall through to it. */
export type Override = (req: FakeRequest) => FakeResponse | undefined;

const ok = (data: unknown, status = 200): FakeResponse => ({ status, body: { data } });
const fail = (status: number, code: string, message: string, details?: Record<string, unknown>): FakeResponse => ({ status, body: { error: { code, message, details } } });

function demoUser(email: string): SessionUser | null {
  if (email === DEMO_ACCOUNTS.admin) return { id: 1, email, role: "admin", storeId: null };
  const store = STORES.find((s) => DEMO_ACCOUNTS.retailer(s.id) === email);
  return store ? { id: 2 + STORES.indexOf(store), email, role: "retailer", storeId: store.id } : null;
}

export function installFakeApi(override?: Override) {
  const data = freshData();
  const updatedAt = new Date().toISOString();
  const inventory = STORES.flatMap((s) => PRODUCTS.map((p) => ({ storeId: s.id, productId: p.id }))).map((r, i) => ({
    id: i + 1, ...r, qty: data.inventory[`${r.storeId}:${r.productId}`] ?? 0, version: 1, updatedAt,
  }));
  const requests: FakeRequest[] = [];

  const defaults = (req: FakeRequest): FakeResponse => {
    const { method, path } = req;
    if (method === "GET" && path === "/health") return ok({ status: "ok" });
    if (method === "GET" && path === "/api/inventory") return ok(inventory);
    if (method === "GET" && path.startsWith("/api/inventory/")) return ok(inventory.filter((r) => r.productId === path.split("/")[3]));
    if (method === "GET" && (path === "/api/reservations" || path === "/api/movements" || path === "/api/notifications")) return ok([]);
    if (method === "GET" && path === "/api/products/search") {
      // Same shared matching as the real API (aliases, typos, relevance).
      return ok(rankProducts(PRODUCTS, req.query.get("q") ?? "").map(({ product }) => ({ product })));
    }
    if (method === "GET" && path === "/api/analytics") return ok(computeAnalytics(data, STORES.map((s) => s.id)));
    if (method === "GET" && path === "/api/analytics/stockouts") return ok(computeStockouts(data, STORES.map((s) => s.id)));
    if (method === "POST" && path === "/api/auth/login") {
      const { email, password } = req.body as { email: string; password: string };
      const user = demoUser(email);
      if (!user || password !== DEMO_ACCOUNTS.password) return fail(401, "unauthorized", "Email or password is incorrect.");
      return ok({ token: `test-token-${user.id}`, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), user });
    }
    return fail(404, "not_found", `No fake route for ${method} ${path}`);
  };

  const fetchMock = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const req: FakeRequest = {
      method: init.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      headers: (init.headers ?? {}) as Record<string, string>,
    };
    requests.push(req);
    const res = override?.(req) ?? defaults(req);
    if (res.status === 204) return new Response(null, { status: 204 });
    return new Response(JSON.stringify(res.body), { status: res.status, headers: { "Content-Type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return { requests, inventory, fetchMock };
}

/** Makes every request fail like an unreachable server. */
export function installUnreachableApi() {
  const fetchMock = vi.fn(async () => {
    throw new TypeError("Failed to fetch");
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
