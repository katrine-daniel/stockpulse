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

Everything runs in the browser with realistic dummy data: **5 fictional stores in Gurgaon, 30 products in 7 categories, sample orders and 7 days of stock history**. Changes are saved to `localStorage`, and **Reset demo** in the header puts everything back.

**Shopper app**
- Search, browse categories, filter to "in stock nearby" and sort by nearest, price or name
- Pick your locality; every product shows the nearest store with stock, the distance, and how many stores have it
- Product page with live counts per store, freshness ("updated 12 min ago") and one-tap reserve for pickup with a pickup code
- Back-in-stock alerts for products that are out everywhere, plus in-stock alternatives from the same category
- **My pickups** lists active reservations (cancel returns the units to the shelf) and alerts

**Retailer dashboard**
- Per-store or network-wide KPIs: products, units on hand, inventory value, low stock, out of stock
- 7-day stock movement chart, shelf-health donut and inventory value by category
- Inventory table with search, category and status filters, inline quantity editing, one-tap +20 restock and "restock all low items"
- Orders (mark ready, complete, cancel) and stock movement history
- Every change shows up immediately in the shopper app. Try it: turn on an alert for Greek Yogurt, restock it here, and watch the alert fire.

**Stockout simulator**
- Pick a product, store, starting stock, crowd size and units per shopper
- Run the same crowd with and without live counts and compare: purchases, shoppers told before leaving, wasted trips and oversold orders

### Frontend structure

```
web/src/
  data/         stores, products, seed inventory/orders/history (TypeScript, deterministic)
  state/        DemoStore: one reducer for inventory, orders, movements and alerts, persisted to localStorage
  lib/          availability (nearest store, alternatives), formatting, hash router
  components/   layout, UI primitives, hand-built SVG charts, reserve dialog, toasts
  pages/        Home, Shop, ProductDetail, Pickups, Retailer, Simulator
```

Scripts: `npm run dev`, `npm run build`, `npm run preview`, `npm run typecheck`.

## Inventory API

> **Headline result:** 500 concurrent buyers race for the last 50 units. Exactly 50 orders succeed, 450 get `409 out_of_stock`, and stock ends at 0. This runs as a test on every change.

Uses Node's built-in SQLite and creates dummy data on first start.

```bash
npm start          # open http://localhost:4000 for the live dashboard
npm run dev:api    # same, restarting on file changes
npm test           # 9 tests, including the 500-buyer race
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
