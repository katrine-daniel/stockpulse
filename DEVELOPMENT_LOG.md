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
