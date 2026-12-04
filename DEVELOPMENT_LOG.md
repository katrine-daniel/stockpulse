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
