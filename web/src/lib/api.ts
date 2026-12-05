/**
 * Tiny client for the StockPulse REST API. The base URL comes from VITE_API_URL at build time
 * (web/.env.development locally, a GitHub Actions variable for Pages). No secrets live here.
 */
export const API_URL = String(import.meta.env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const CLIENT_KEY = "stockpulse-client-id";
let clientId: string | null = null;

/** A random id for this browser, so "my pickups" and alerts survive a reload. Not a login. */
export function getClientId() {
  if (clientId) return clientId;
  try {
    clientId = localStorage.getItem(CLIENT_KEY);
  } catch {
    /* storage blocked */
  }
  if (!clientId || !/^[A-Za-z0-9-]{8,64}$/.test(clientId)) {
    clientId = crypto.randomUUID?.() ?? `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    try {
      localStorage.setItem(CLIENT_KEY, clientId);
    } catch {
      /* the id still works for this visit */
    }
  }
  return clientId;
}

export const newIdempotencyKey = () => crypto.randomUUID?.() ?? `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

interface Options {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  /**
   * true: retailer action: send the sign-in token, and end the session if the server rejects it (401).
   * "optional": send the token if signed in (the server shows more detail), but never end the session.
   */
  auth?: boolean | "optional";
}

// Set by lib/auth.ts, which imports this module (kept as hooks to avoid an import cycle).
let authHooks: { header: () => Record<string, string>; rejected: (message: string) => void } | null = null;
export function setAuthHooks(h: typeof authHooks) {
  authHooks = h;
}

/** Calls the API and returns the `data` field, or throws ApiError with the server's error code. */
export async function api<T>(path: string, opts: Options = {}): Promise<T> {
  if (!API_URL) throw new ApiError(0, "no_api", "No API URL is configured.");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 15_000);
  opts.signal?.addEventListener("abort", () => ctrl.abort());
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: opts.method ?? "GET",
      headers: { "X-Client-Id": getClientId(), ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}), ...(opts.auth ? authHooks?.header() : {}), ...opts.headers },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: ctrl.signal,
    });
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    throw new ApiError(0, ctrl.signal.aborted ? "timeout" : "network_error", ctrl.signal.aborted ? "The server took too long to answer." : "Can't reach the StockPulse server.");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return undefined as T;
  let json: { data?: T; error?: { code: string; message: string; details?: Record<string, unknown> } } = {};
  try {
    json = await res.json();
  } catch {
    /* non-JSON body */
  }
  if (res.status === 401 && opts.auth === true && authHooks?.header().Authorization) authHooks.rejected(json.error?.message ?? "Please sign in again.");
  if (!res.ok) throw new ApiError(res.status, json.error?.code ?? "http_error", json.error?.message ?? `Request failed (${res.status}).`, json.error?.details);
  return json.data as T;
}
