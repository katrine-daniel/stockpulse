/**
 * Build-time settings of the web app, checked by vite.config.ts so a bad value fails the build
 * instead of shipping a site that can't reach its API.
 *
 * - VITE_API_URL: the API's base URL. Empty = the offline demo (sample data in the browser).
 *   Production builds need https, because the site is served over https and browsers block
 *   http requests from it. http is only accepted for localhost, to preview a local API.
 * - VITE_BASE: the path the site is served from (GitHub Pages: /stockpulse/). Must start and end with "/".
 */
export interface WebEnv {
  apiUrl: string;
  base: string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function checkWebEnv(env: Record<string, string | undefined>, opts: { production: boolean }): WebEnv {
  const apiUrl = (env.VITE_API_URL ?? "").trim().replace(/\/+$/, "");
  if (apiUrl) {
    let url: URL | null = null;
    try {
      url = new URL(apiUrl);
    } catch { /* reported below */ }
    if (!url || !["http:", "https:"].includes(url.protocol)) {
      throw new Error(`VITE_API_URL must be an http(s) URL like https://stockpulse-api.onrender.com, got "${apiUrl}"`);
    }
    if (url.search || url.hash || url.username || url.password) {
      throw new Error(`VITE_API_URL must be a plain base URL without query, hash or credentials`);
    }
    if (opts.production && url.protocol !== "https:" && !LOCAL_HOSTS.has(url.hostname)) {
      throw new Error(`VITE_API_URL must use https in production builds (got "${apiUrl}"). Leave it empty for the offline demo.`);
    }
  }
  const base = env.VITE_BASE ?? "/stockpulse/";
  if (!base.startsWith("/") || !base.endsWith("/")) {
    throw new Error(`VITE_BASE must start and end with "/", e.g. /stockpulse/ or /, got "${base}"`);
  }
  return { apiUrl, base };
}
