# StockPulse

**Why do shoppers visit stores only to find items unavailable?** StockPulse shows which nearby stores actually have a product before you leave home, lets you hold it for pickup, and gives retailers one live view of every shelf.

**[▶ Try the live demo](https://katrine-daniel.github.io/stockpulse/)** · no sign-up, runs in your browser

[![CI](https://github.com/katrine-daniel/stockpulse/actions/workflows/ci.yml/badge.svg)](https://github.com/katrine-daniel/stockpulse/actions/workflows/ci.yml)
[![Deploy](https://github.com/katrine-daniel/stockpulse/actions/workflows/pages.yml/badge.svg)](https://github.com/katrine-daniel/stockpulse/actions/workflows/pages.yml)

This repo has two parts:

| Part | What it is | Run it |
|---|---|---|
| **Frontend demo** (`web/`) | React + TypeScript + Tailwind app: shopper app, retailer dashboard and stockout simulator, running entirely on local dummy data | `npm run dev` |
| **Inventory API** (`src/`) | Fastify + SQLite API that never oversells, with a live SSE dashboard | `npm start` |

## Frontend demo

Needs Node.js 24 or newer. No API, backend, database or API keys.

```bash
npm install
npm run dev        # open http://localhost:5173
```

Everything runs in the browser with realistic dummy data: **5 fictional stores in Gurgaon, 30 products in 7 categories, sample orders and 7 days of stock history**. Changes are saved to `localStorage`, and **Reset** in the header puts everything back. Sample numbers are labelled as sample data throughout; nothing claims to be live. Design: deep navy `#172B3A`, teal `#16A6A0` for availability, `#F8F9F7` background, Inter, from phone to desktop (bottom tab bar below laptop width).

**Shopper app (the landing page)**
- "Know it's in stock before you go." Search with live suggestions (keyboard friendly), Gurgaon locality picker, categories and "Popular near you"
- Product cards with photo, price, status, quantity, nearest store, distance, a **freshness indicator** (how recent the count is) and Reserve for pickup
- Product page with store-wise availability and in-stock alternatives when it's sold out
- **Reservations**: pick a store and quantity, get a pickup code and a **live countdown**; holds expire after 2 hours and the units go back on the shelf. Cancel any time
- Back-in-stock alerts, and **Pickups** lists active, past and expired reservations

**Stores**
- List view and a schematic map view of the five sample stores, with distance from your chosen area, opening hours and open/closed status, stock on hand, last update and a **Directions** link (opens Google Maps)
- "Check stock of" a product to see its count at every store on the map

**Retailer dashboard**
- KPIs: total products, total inventory, low-stock items, pending reservations
- **Smart restock recommendations** from the last 7 days of sales: days of cover and a suggested quantity that covers a week
- Sales and stock chart with weekly revenue, top sellers, shelf health and value by category
- Inventory table with search, filters, inline editing and validation; **per-product history panel** (7-day stock chart, sales rate, every change)
- Recent orders (mark ready, complete, cancel). Every change shows up immediately in the shopper app

**Stockout impact simulator**
- Choose a product and set stores, inventory, customer demand and units per customer
- Runs the same crowd **without** StockPulse (stale counts) and **with** it (live counts)
- Shows fulfilment rate, missed customers, lost sales, **revenue lost in ₹**, wasted trips and stock stranded in the wrong store, with before/after charts. All calculated from the inputs in `web/src/lib/simulator.ts`

**How it works** (`#/about`) explains the problem, the approach and the tech stack.

**Reservation safety in the demo.** All state changes go through one pure reducer (`web/src/state/logic.ts`) and are applied to the latest state synchronously, so two reservations in the same moment can't both take the last unit. 18 tests in `test/web-logic.test.ts` cover this, plus expiry, cancellation, alerts, restock maths and the simulator.

Product photos are from [Unsplash](https://unsplash.com) (Unsplash License), stored in `web/public/products/`. If a photo fails to load, the card falls back to a category icon.

### Frontend structure

```
web/src/
  data/         stores, products, seed inventory/orders/history (TypeScript, deterministic)
  state/        logic.ts: pure reducer and business rules (tested); DemoStore.tsx: React provider + localStorage
  lib/          simulator (stockout impact), availability, formatting, countdown, hash router
  components/   layout, UI primitives, search with suggestions, SVG charts, reserve dialog, toasts, error boundary
  pages/        Shop (landing), Stores, ProductDetail, Pickups, Retailer, Simulator, Home ("How it works")
web/public/products/   product photos
```

Scripts: `npm run dev`, `npm run build`, `npm run preview`, `npm run typecheck`.

## Inventory API

> **Headline result:** 500 concurrent buyers race for the last 50 units. Exactly 50 orders succeed, 450 get `409 out_of_stock`, and stock ends at 0. This runs as a test on every change.

Uses Node's built-in SQLite and creates dummy data on first start.

```bash
npm start          # open http://localhost:4000 for the live dashboard
npm run dev:api    # same, restarting on file changes
npm test           # 27 tests: the API (incl. the 500-buyer race) and the demo logic
npm run seed       # reset the dummy data
```

### Live dashboard

Open `http://localhost:4000` after `npm start`:

- **Where can I buy it?** Pick a product and click the Bengaluru map where you are. The closest stores with stock are listed, with how fresh each number is. Dot size shows stock.
- **Stock across the network.** A store × product heatmap. Cells flash red on a sale and green on a restock, pushed live from the server.
- **The 50-unit race.** Sets one item to 50 units, then fires 500 orders from the browser at once. Watch exactly 50 succeed.
- **Simulate shoppers.** Random orders and restocks across all stores, so the dashboard looks like a busy evening.
- **Oversold counter.** Always 0. If it ever isn't, something is broken.

### Architecture

```mermaid
flowchart LR
  B[Browser dashboard] -- REST --> API[Fastify API]
  API -- atomic UPDATE in a transaction --> DB[(SQLite)]
  API -- publish change --> BUS[In-process event bus]
  BUS -- Server-Sent Events --> B
```

### API

| Method | Path | What it does |
|---|---|---|
| GET | `/health` | Liveness check |
| GET | `/stores` | All stores |
| GET | `/products` | All products (prices in paise) |
| GET | `/stores/:storeId/products/:productId/availability` | Stock for one item at one store, with `lastUpdated` |
| GET | `/products/:productId/nearby?lat=&lng=&limit=` | Stores that have it in stock, closest first |
| POST | `/orders` | Place an order. Requires an `Idempotency-Key` header |
| POST | `/inventory/restock` | Add stock to an item at a store |
| GET | `/inventory` | Every store × product stock level |
| GET | `/stats` | Orders, units sold, out-of-stock and oversold counts |
| GET | `/events` | Live stock changes (Server-Sent Events) |
| POST | `/demo/set-stock` | Demo only: set an exact quantity. Disabled with `DEMO=off` |

Example order:

```bash
curl -X POST http://localhost:4000/orders \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-abc-12345" \
  -d '{"storeId":1,"items":[{"productId":2,"qty":1}]}'
```

### Design decisions

**One conditional UPDATE instead of read-then-write.** Stock is decremented with
`UPDATE inventory SET qty = qty - ? WHERE ... AND qty >= ?`. If it changes 0 rows, there wasn't enough stock. Reading the quantity first and then writing it leaves a gap where two buyers both see "1 left". This approach has no such gap, and it works the same way on Postgres.

**All-or-nothing orders.** All items in an order are decremented inside one transaction. If any item is short, the whole order rolls back.

**Idempotency keys.** Mobile networks retry requests. Each order needs an `Idempotency-Key`, and the first response is stored. A retry with the same key gets the same answer instead of a second order. Reusing a key with a different order body returns `422`.

**Freshness on every answer.** Availability includes `lastUpdated` and a `version`, so an app can show "updated 2 min ago" instead of pretending stale stock is live.

**Server-Sent Events instead of WebSockets.** Stock updates only flow from server to browser, so one-way SSE is enough. It runs over plain HTTP, reconnects on its own and needs no extra library.

**Money as integers.** Prices are stored in paise, so there are no floating-point rounding errors.

### What changes at 100x scale

- SQLite → Postgres (the SQL is already compatible), with read replicas for availability lookups
- An in-memory cache, then Redis, for availability reads
- An outbox table plus a message queue (Kafka) to push stock changes to apps in real time
- A geo index (PostGIS) instead of computing distances in code

## Roadmap

- [x] Phase 1–2: core API, no-oversell guarantee, idempotency, tests
- [x] Phase 3a: live stock updates over Server-Sent Events, live dashboard
- [x] Phase 4a: shopper simulator, `/stats`
- [x] GitHub Actions CI
- [ ] Phase 3b: availability cache with invalidation
- [ ] Phase 4b: rate limiting, latency metrics
- [ ] Phase 5: load-test numbers, live deploy
