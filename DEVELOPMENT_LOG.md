# StockPulse Development Log

One focused, tested improvement per working day. Newest entries at the bottom; earlier entries are never rewritten.
A commit can't contain its own hash, so each entry names its commit message, and the next day's entry records the previous day's hash under **Previous commit**.

**Before Day 1** (project history, for context): frontend demo → redesign → product polish → full-stack upgrade (`cfef2bf`: Fastify + SQLite REST API, reservations with idempotency, SSE, Render and Pages configs, 41 tests).

---

## Day 1 – 2026-12-03

**Task:** Resync live data after the real-time (SSE) connection drops.

**Why:** The browser keeps one Server-Sent Events connection to the API. `EventSource` reconnects by itself, but any stock change sent while it was disconnected (server restart, Render free-plan sleep, flaky Wi-Fi) was lost, so the page silently showed stale stock while the header still said "Live API". For an app that promises "know it's in stock before you go", that was the most important correctness gap.

**Changes:**
- On every reconnect, the app reloads the full snapshot (inventory, reservations, movements, alerts) from the API before trusting the stream again. If the server is still waking up, it stays in the reconnecting state until the next successful connection.
- New `live` state in the data provider; the header badge shows "Reconnecting…" (amber) while the live connection is down instead of claiming "Live API".
- The API → app data conversion moved into a pure, tested function (`fromApiSnapshot`), shared by the first load and the resync.

**Files modified:**
- `web/src/lib/snapshot.ts` (new): `fromApiSnapshot`, DTO types, `toAlert`
- `web/src/state/DemoStore.tsx`: `loadSnapshot()`, resync on reconnect, `live` flag
- `web/src/components/Layout.tsx`: "Reconnecting…" badge
- `test/web-logic.test.ts`: 2 tests for the snapshot conversion
- `DEVELOPMENT_LOG.md` (new)

**Tests:**
- `npm test`: 43/43 pass (23 API, 20 logic, 2 of them new)
- `npm run typecheck` (web + server): clean
- `npm run build`: passes
- Manual end-to-end in the browser: page open on the retailer view (apples at Aravali = 17, "Live API") → stopped the API → badge "Reconnecting…" → changed the count to 33 directly in SQLite → restarted the API → within 3 s the page showed 33 and "Live API" again → a later API change still streamed in live.

**Commit:** `fix: resync live data after the SSE connection drops`

---

## Day 2 – 2026-12-04

**Previous commit:** `f2d410f`

**Task:** Retailer authentication and role-based access.

**Why:** Anyone who could reach the API could change any store's stock counts or mark any pickup ready or collected. A production inventory app needs to know who is changing stock and limit each retailer to their own store, while shoppers keep reserving without an account.

**Changes:**
- Migration 2 (append-only): `users` table (email unique, `password_hash`, role `admin` | `retailer`, `store_id` NULL for admins, CHECK that retailers have a store). Databases from Day 1 upgrade in place and keep their data.
- `src/auth.ts`: scrypt password hashing with a random salt per user and `timingSafeEqual` comparison; HMAC-SHA256 signed tokens with expiry; the same generic 401 for a wrong password or an unknown email (an unknown email still runs one scrypt check, so timing doesn't reveal which accounts exist). Only `node:crypto`, no new dependency.
- Demo accounts (sample data, idempotent): `admin@stockpulse.demo` and `retailer.s1…s5@stockpulse.demo`, password from `DEMO_PASSWORD` (default `stockpulse-demo`), created on start and by `db:setup` / `db:seed`. Changing `DEMO_PASSWORD` re-hashes them on the next start.
- New endpoints `POST /api/auth/login` and `GET /api/auth/me`. `PATCH /api/inventory/:id` and `PATCH /api/reservations/:id` need `Authorization: Bearer`: 401 `unauthorized` (missing, invalid or expired), 403 `forbidden` for a retailer on another store; admins may act on all.
- `DELETE /api/reservations/:id`: the shopper who made the reservation (same `X-Client-Id`) can still cancel it; anyone else needs a token for that store. Before, anyone could cancel any reservation by id.
- Config: `AUTH_SECRET` (min. 32 characters; random per process with a warning if unset), `TOKEN_TTL_MINUTES` (default 120, validated), `DEMO_PASSWORD`. CORS allows the `Authorization` header.
- Frontend (API mode): the Retailer page shows a sign-in card with the demo accounts labelled "Demo only" and one-click "Use" buttons; the token is kept in `sessionStorage`; retailer requests send it; a store retailer only sees their store in the picker (an admin also gets "All 5 stores"); the header shows who is signed in with a Sign out button; a 401 ends the session and shows the sign-in card with the reason; a 403 shows "Not allowed for this account". The token is dropped automatically when it expires. Offline demo unchanged (no sign-in).
- Small fix found while testing: the "Restocked …" success toast appeared even when the restock request failed. `restock()` now reports success and the toast only shows when it was saved.

**Files modified:**
- `src/auth.ts` (new), `src/db.ts` (migration 2), `src/app.ts` (auth routes and guards), `src/config.ts`, `src/server.ts`, `src/seed.ts`
- `web/src/lib/auth.ts` (new), `web/src/lib/session.ts` (new), `web/src/lib/api.ts`, `web/src/state/DemoStore.tsx`, `web/src/pages/Retailer.tsx`
- `test/auth.test.ts` (new), `test/api.test.ts` (retailer calls now sign in; shopper cancels send their client id), `test/web-logic.test.ts`
- `.env.example`, `render.yaml` (AUTH_SECRET `generateValue: true`, TOKEN_TTL_MINUTES, DEMO_PASSWORD), `docs/API.md`, `README.md`, `DEVELOPMENT_LOG.md`

**Tests:**
- `npm test`: 58/58 pass (23 API, 13 auth (new), 22 logic (2 new)). Auth tests: hashes are salted scrypt and never contain the password; login success; identical 401 for wrong password and unknown email; missing, tampered, expired and other-secret tokens → 401; 401 without a token, 403 for another store's retailer, admin allowed on every store; reservation status changes and cancels follow the same rules; CORS allows `Authorization`; a Day 1 database upgrades and keeps its data; config validation.
- `npm run typecheck`: clean. `npm run build`: passes (main bundle 400.4 kB, 120.5 kB gzip).
- Manual browser check (API on port 3100, Vite on 5173): sign-in card with demo accounts → wrong password shows "Email or password is incorrect." → retailer s1 signs in, picker shows only Aravali Fresh Market, restock saved through the API (bananas 0 → 24) → a tampered token on the next restock returns to the sign-in card with "Your sign-in is not valid. Please sign in again." → admin sees all 5 stores and "All 5 stores" → Sign out clears the session → with the API stopped, the offline demo opens the dashboard without sign-in.

**Commit:** `feat: retailer sign-in and role-based access for stock changes`

---

## Day 3 – 2026-12-05

**Previous commit:** `d1cd7e7`

**Task:** Privacy and database cleanup.

**Why:** Anyone could list every reservation with the customer's name and pickup code, and the live event stream sent the same details to every open browser. A pickup code is all you need to collect an order, so that was a real leak. The API also quietly kept every idempotency key, movement and closed reservation forever. On top of that, Fastify's default validator silently *dropped* unknown fields instead of rejecting them, so `additionalProperties: false` wasn't doing what the schemas said.

**Changes:**
- `src/privacy.ts` (new): a reservation is shown in full only to the shopper who made it (same `X-Client-Id`) and to a signed-in admin or retailer of its store. Everyone else gets `"redacted": true` with the name shortened (`"R***"`) and the pickup code hidden (`"SP-****"`). Applied to `GET /api/reservations`, `GET /api/reservations/:id`, the PATCH/DELETE responses and the SSE stream (always the public view). Client ids are never returned. On reads, a bad token just gives the public view instead of a 401.
- Validation: unknown body and query fields now get 400 `validation_error` (AJV `removeAdditional: false`). Free text (`customer`, `pickupSlot`, `note`) rejects control characters and `<` `>` and is trimmed before saving (a blank note falls back to the default). Stricter `Idempotency-Key` format, an email format on login, and a client id pattern on `/api/events`.
- Cleanup: `Services.cleanup()` deletes idempotency keys older than 24 h, movements older than 90 days, and cancelled/expired reservations (and their items first) closed more than 30 days ago, all in one transaction. It runs at server start and every hour (`cleanupMs` option) and logs counts when it removed anything. Open and completed reservations are kept.
- Migration 3 (append-only): indexes `idempotency_keys_created` and `reservations_closed` for the cleanup queries (old movements use the existing `movements_at`).
- Expiry sweeper checked: a new test proves the background timer releases expired holds with no request, exactly once.
- Frontend (API mode): reservations are loaded with the sign-in token when there is one (`auth: "optional"`, which never ends the session), reloaded on sign-in and sign-out, and a new reservation arriving on the live stream is fetched in full when the signed-in retailer manages its store. A new pure helper `mergeOrder` makes sure a public live update never overwrites details the browser already has (your own pickup code stays visible). Offline demo unchanged.

**Files modified:**
- `src/privacy.ts` (new), `src/app.ts`, `src/services.ts`, `src/db.ts` (migration 3)
- `web/src/lib/api.ts`, `web/src/lib/snapshot.ts`, `web/src/state/DemoStore.tsx`, `web/src/data/types.ts`
- `test/privacy.test.ts` (new), `test/web-logic.test.ts`
- `docs/API.md`, `README.md`, `DEVELOPMENT_LOG.md`

**Tests:**
- `npm test`: 72/72 pass (23 API, 13 auth, 13 privacy (new), 23 logic (1 new)). The privacy tests cover masking for the public, another store's retailer and a bad token versus full details for the owner, the store's retailer and an admin; no client id in any response; the SSE stream sends only the public view (real HTTP connection); unknown fields, control characters, markup, over-long text and malformed keys, emails and client ids rejected; trimming; the sweeper; cleanup counts, boundaries (23 h / 25 h, 89 / 91 days, 29 / 31 days), no orphaned items, idempotent re-run, index use (`EXPLAIN QUERY PLAN`) and cleanup at start.
- `npm run typecheck`: clean. `npm run build`: passes (main bundle 401.2 kB, 120.8 kB gzip).
- Manual browser check (API on port 3100, Vite on 5173): `curl` of the public list shows `"customer":"A***","pickupCode":"SP-****"`. Signed in as the store s1 demo retailer, another shopper's reservation shows "Meera Iyer"; a new reservation made with `curl` while signed in appeared live as "Kabir Singh" (fetched in full after the public event). Signing out reloads reservations. No console errors. Servers stopped afterwards.

**Commit:** `feat: hide customer details from public reservation views and clean up old data`

---

## Day 4 – 2026-12-06

**Previous commit:** `2d02963`

**Task:** API security.

**Why:** The API had no limit on how fast one client could call it, so the sign-in could be brute-forced and reservations or alerts could be spammed to tie up stock. Responses had no security headers, and the error handler was the last line of defence against leaking internals, so it needed a review and tests.

**Changes:**
- `@fastify/rate-limit` (the only new dependency): per-IP limits, in memory. Defaults: `POST /api/auth/login` 10 per 10 minutes, `POST /api/reservations` and `POST /api/notifications` 20 per minute each, every other route 300 per minute, `/health` never limited. Over the limit: 429 `rate_limited` in the usual error shape with `details.retryAfterSeconds`, plus `Retry-After` and `X-RateLimit-*` headers. Configurable with `RATE_LIMIT_GLOBAL`, `RATE_LIMIT_WRITES`, `RATE_LIMIT_LOGIN` (0 turns one off), validated at start.
- `TRUST_PROXY` (default `false`; `true` in render.yaml) so limits and logs use the real client IP behind Render's proxy. Left off locally because a client could otherwise fake its IP with `X-Forwarded-For`.
- Routes now live in a child scope registered after the rate limiter, which is what makes the per-route limits apply (the route code itself is unchanged, only indented).
- Security headers on every response through an `onSend` hook: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, a strict `Content-Security-Policy` (`default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`), `Cross-Origin-Opener-Policy: same-origin`, HSTS over HTTPS only, `Cache-Control: no-store` on sign-in. The SSE stream skips `onSend`, so it adds them itself.
- Every request gets a random UUID (`X-Request-Id`). A 500 returns a generic message with `details.requestId`; the error, SQL and stack are logged server-side under that id and never sent to the client. Other 4xx errors not raised by Fastify itself get a generic message too. New codes `payload_too_large` (413) and `unsupported_media_type` (415). 30 s request timeout; 404 messages no longer echo very long paths.
- Validation review: every route already had body/param schemas; routes without query parameters now reject any (`validation_error`), like the rest of the API.
- No frontend change needed: the app already shows the server's error message, so a 429 reads "Too many requests. Please wait … and try again."

**Files modified:**
- `src/app.ts`, `src/config.ts`, `src/server.ts`, `package.json`, `package-lock.json`
- `test/security.test.ts` (new), `test/api.test.ts` and `test/auth.test.ts` (rate limits off there: one app per file and a 500-request race test; limits are tested in security.test.ts)
- `.env.example`, `render.yaml` (`TRUST_PROXY`, `RATE_LIMIT_*`), `docs/API.md`, `README.md`, `DEVELOPMENT_LOG.md`

**Tests:**
- `npm test`: 91/91 pass (23 API, 13 auth, 13 privacy, 19 security (new), 23 logic). Security tests: 429 with `Retry-After` for login, reservations, alerts and the global limit; another IP (directly or via a trusted proxy) keeps its own budget; `/health` never limited; limits can be turned off; headers on 200, 400, 404, 429 and the SSE stream; unique request ids; `no-store` on sign-in; HSTS only over HTTPS; unknown query parameters, 40 KB bodies and XML bodies rejected; a dropped table gives a generic 500 whose body contains no SQL, table name or stack while the log has the full error under the same request id; config validation.
- `npm run typecheck`: clean. `npm run build`: passes (main bundle 401.2 kB, 120.8 kB gzip; unchanged).
- Manual check (API on port 3100 with `RATE_LIMIT_LOGIN=2`): headers present on `/api/stores` and the CORS preflight for `PATCH` with `Authorization`; third wrong login → 429 with `Retry-After: 600`; `?debug=1` on `/api/stores/s1` → 400. Server stopped afterwards.

**Commit:** `feat: rate limits, security headers and safe error responses`

---

## Day 5 – 2026-12-07

**Previous commit:** `2d7e177`

**Task:** Frontend + API integration tests.

**Why:** The API and the shared logic were well tested, but nothing checked the React app itself: a broken search box, reserve dialog or sign-in card would only be found by hand. The API tests also checked each rule on its own, not the full journeys the app depends on.

**Changes:**
- Dev dependencies: `vitest`, `@testing-library/react`, `@testing-library/user-event`, `jsdom`, plus `@testing-library/dom` (the required peer of the React library). `vitest.config.ts` runs `web/src/**/*.test.tsx` in jsdom with an empty `VITE_API_URL`, so the app starts in offline-demo mode by default.
- `web/src/test/setup.ts`: clean storage and hash before each test, a silent `EventSource` (jsdom has none). `render.tsx`: renders the app or one component inside the same providers as `main.tsx`. `fakeApi.ts`: an in-memory stand-in for the API installed as `fetch`, built from the shared sample data, with the same `{ data }` / `{ error }` shapes and per-test overrides. Files that test "Live API" mode set `VITE_API_URL` with `vi.hoisted` + `vi.stubEnv` before the app loads.
- Frontend tests (23): search results, suggestions (popular, products, categories, keyboard) and the empty state; the reserve dialog offline (success, cancel, stock goes down, out of stock, quantity limits) and against the API (one POST with an Idempotency-Key, sold-out and partial-stock answers); retailer sign-in (demo accounts labelled demo only, success, wrong password, store-scoped vs admin picker, sign-out, 401 on an action signs out); the offline-demo fallback (banner, Retry, no sign-in offline, "Use the offline demo instead" while the server wakes).
- `test/flows.test.ts` (3 API integration tests): login → restock (401/403 checks) → shopper sees stock and search offers it → reserve → public view for others → cancel → stock restored once, with the movement log checked; a back-in-stock alert received on the real SSE stream by the subscriber only, listed after reload, not fired twice; a pickup from Reserved to Completed by the right store.
- Scripts: `npm run test:api` (node:test), `npm run test:web` (Vitest), `npm test` runs both. CI runs them as two named steps.
- No app code changed: every test passed against the existing components.

**Files modified:**
- `package.json`, `package-lock.json`, `vitest.config.ts` (new), `.github/workflows/ci.yml`
- `web/src/test/` (new): `setup.ts`, `render.tsx`, `fakeApi.ts`, `search.test.tsx`, `reserve.test.tsx`, `reserve-api.test.tsx`, `retailer.test.tsx`, `offline-fallback.test.tsx`
- `test/flows.test.ts` (new)
- `README.md`, `DEVELOPMENT_LOG.md`

**Tests:**
- `npm test`: 117/117 pass. `test:api` 94 (23 API, 13 auth, 13 privacy, 19 security, 3 flows (new), 23 logic); `test:web` 23 (new) in 5 files, no warnings.
- `npm run typecheck`: clean (the test files are type-checked with the web app). `npm run build`: passes (main bundle 401.2 kB, 120.8 kB gzip; unchanged, tests are not bundled).

**Commit:** `test: frontend tests with Vitest and end-to-end API flow tests`

---

## Day 6 – 2026-12-08

**Previous commit:** `8fda113`

**Task:** CI/CD and performance.

**Why:** Nothing checked code style or common React mistakes, the live site deployed on every push even if the tests failed, every visitor downloaded the retailer dashboard and simulator just to search for milk, and a wrong `VITE_API_URL` or server variable was only found after deploying.

**Changes:**
- ESLint 10 with a flat config (`eslint.config.js`): `@eslint/js` + typescript-eslint recommended for all TypeScript, the React hooks rules (`rules-of-hooks`, `exhaustive-deps`) for the web app, `eqeqeq`, and `no-console` in the browser code only. `npm run lint` fails on any warning. The plugin's React Compiler rules (purity, refs, set-state-in-effect) are left off: the app doesn't use the compiler and those patterns work.
- TypeScript 7 has no JavaScript API, and typescript-eslint needs one (it supports up to 6.0). The `typescript` package slot now holds Microsoft's official `@typescript/typescript6` (the TS 6 API) for typescript-eslint, TypeScript 7 stays as `typescript-native`, and `npm run typecheck` calls it directly (`.bin/tsc` now points at TS 6, so it isn't used).
- Lint findings, all hooks dependency lists: the retailer stock table now depends on `qty` and `data.updatedAt` instead of only `data.inventory` (so the "updated" time can't go stale), and computes its store list from `scope` inside the memo; the simulator memo depends on `inputs` instead of four of its fields. Four intentional lists (keyed by id or by `ids.join()`, or the connect-once effect) are kept with a comment saying why. No other code changed.
- Lazy loading: the Retailer, Simulator, Stores and How-it-works pages are loaded with `React.lazy` + `Suspense`, with a skeleton placeholder. The shop, product and pickups pages stay in the main bundle. One test now waits for the lazily loaded Retailer page.
- Main bundle: **401.2 kB (120.8 kB gzip) before → 330.5 kB (103.6 kB gzip) after** (−18 % / −14 % gzip). New chunks: Retailer 37.7 kB, Simulator 16.7 kB, Stores 11.1 kB, Home 9.2 kB.
- Web build configuration: `scripts/web-env.ts`, called from `vite.config.ts`, checks `VITE_API_URL` (empty, or an http(s) base URL without query or credentials; https required in production builds, except localhost) and `VITE_BASE` (must start and end with `/`). A bad value fails the build.
- Server configuration fails fast: `LOG_LEVEL` must be a known level, `SEED_ON_START` must be `true`/`false` (it used to treat anything else as true), `HOST` and `DB_PATH` can't be empty, and each `CORS_ORIGINS` entry must be a bare http(s) origin (a path or trailing slash would never match a browser's `Origin`). `src/server.ts` prints `Invalid configuration: …` and exits with code 1, no stack trace.
- CI: lint, type-check, API tests, frontend tests, then a production build with the same `VITE_API_URL` repository variable and base path as Pages, and bundle sizes in the run summary. Pages now deploys only after CI passes for a push to main (`workflow_run`), checking out the exact commit CI tested; manual runs still work.

**Files modified:**
- `eslint.config.js` (new), `package.json`, `package-lock.json`
- `web/src/App.tsx`, `web/src/pages/Retailer.tsx`, `web/src/pages/Simulator.tsx`, `web/src/lib/useRemote.ts`, `web/src/state/DemoStore.tsx`
- `vite.config.ts`, `scripts/web-env.ts` (new), `src/config.ts`, `src/server.ts`
- `.github/workflows/ci.yml`, `.github/workflows/pages.yml`
- `test/config.test.ts` (new), `web/src/test/lazy-pages.test.tsx` (new), `web/src/test/offline-fallback.test.tsx`
- `.env.example`, `web/.env.example`, `README.md`, `DEVELOPMENT_LOG.md`

**Tests:**
- `npm test`: 130/130 pass. `test:api` 101 (23 API, 13 auth, 13 privacy, 19 security, 3 flows, 7 configuration (new), 23 logic); `test:web` 29 in 6 files (6 new: each lazy page renders after its skeleton, the shop needs none).
- `npm run lint`: clean (0 errors, 0 warnings). `npm run typecheck`: clean (TypeScript 7). `npm run build`: passes; an http `VITE_API_URL` and a base path without slashes fail the build as intended, https and localhost URLs pass.
- Manual check (API on port 3100, Vite dev with `VITE_API_URL=http://localhost:3100`): "Live API" mode, the Simulator and Retailer pages load on demand, demo admin sign-in shows the dashboard, no console errors. Servers stopped afterwards.

**Commit:** `ci: lint, production build checks, CI-gated deploys and lazy-loaded pages`

---

## Day 7 – 2026-12-09

**Previous commit:** `caf9947`

**Task:** Smarter search.

**Why:** Shoppers in Gurgaon often type the Hindi name ("doodh", "chawal", "anda") or make a small typo on a phone keyboard, and both returned "No products match". The empty state was a dead end, and the API and the offline demo used different matching and ordering.

**Changes:**
- New shared module `web/src/state/search.ts` (pure TypeScript, run by Node for the API and bundled for the offline demo): `SYNONYMS` (doodh/dudh → milk, tamatar → tomato, anda/ande → egg, atta → atta/flour, chawal → rice, pyaz/pyaaz/kanda → onion, kela → banana, seb → apple, dahi → curd/yogurt, chai → tea, makhan → butter, paneer → cheese, namak → salt, chana/chole, gajar, palak, santra, aam, badam, sarson, tel, biscuit, roti, sabun…), `matchProduct`, `rankProducts`, `didYouMean` and an edit distance that counts a swap of neighbours as one edit.
- Rules: every query word must match (as before); a word matches as plain text in the name, brand, category (id and display name, so "vegetables" works) or description, or through its alias, or, for words of 5+ letters, with one edit against a word in the name, brand or category (not the description, to avoid false hits). Misspelt aliases of 5+ letters work too ("tamatr"). `%` and `_` stay literal.
- Relevance kept and extended: the first word decides (name starts with it → name contains it → other text → typo in name → typo elsewhere), the other words break ties, then the nearest store. Alias matches rank like the English word they stand for.
- API: `svc.search` now uses the shared ranking on the products of the chosen category (30 rows; the category filter stays in SQL, no other new queries, so no new index is needed). Each result has a new `match` field (`null`, `{ alias: { word, means } }` or `{ typo: { word, fixed } }`) and `meta.didYouMean` is a corrected query when the words find nothing (not when a filter hid real matches). Response shape otherwise unchanged.
- Offline demo: `useProductSearch` uses the same `rankProducts`, and now sorts by relevance first when there is a query (the API mode already did), so both modes give the same order.
- Suggestions show the alias that matched ("doodh → Toned Milk") and, when nothing matches, a "Did you mean milk?" option that corrects the query.
- Empty state: "No results for "mlik" — did you mean milk?" with a "Search for "milk"" button, "Clear filters", a hint to try a Hindi name, and up to five popular products as links.
- Choices: an alias with no product in the sample catalogue (pyaz/kanda → onion) finds nothing rather than something unrelated; paneer maps to cheese (the closest sample product); short words (under 5 letters) get "did you mean" instead of automatic typo matching, because they have too many one-edit neighbours (e.g. "mlik" → milk is suggested, not silently matched).

**Files modified:**
- `web/src/state/search.ts` (new)
- `src/services.ts`, `src/app.ts`
- `web/src/lib/useRemote.ts`, `web/src/components/SearchBox.tsx`, `web/src/pages/Shop.tsx`
- `test/search.test.ts` (new), `test/api.test.ts`, `web/src/test/search.test.tsx`, `web/src/test/search-api.test.tsx` (new), `web/src/test/fakeApi.ts` (the fake API now uses the shared ranking)
- `docs/API.md`, `README.md`, `DEVELOPMENT_LOG.md`

**Tests:**
- `npm test`: 166/166 pass. `test:api` 132 (26 API (3 new), 13 auth, 13 privacy, 19 security, 3 flows, 7 configuration, 28 search (new), 23 logic); `test:web` 34 in 7 files (5 new: alias suggestion, typo, did-you-mean in the empty state and in the suggestions, alias label in "Live API" mode).
- `npm run lint`: clean. `npm run typecheck`: clean. `npm run build`: passes; main bundle 336.4 kB (105.7 kB gzip), +5.9 kB for the search module and empty state.
- Manual check (API on port 3100, Vite with `VITE_API_URL=http://localhost:3100`, "Live API" mode): "doodh" suggests "doodh → Toned Milk" and shows 1 result; "mlik" shows "Did you mean milk?" in the suggestions and the empty state with popular products; `GET /api/products/search?q=mlik` returns `didYouMean: "milk"`; no console errors. Servers stopped afterwards.

**Commit:** `feat: typo-tolerant search with Hindi/English aliases and did-you-mean`
