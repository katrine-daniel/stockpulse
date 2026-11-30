# StockPulse

A store inventory API that tells shoppers what's in stock nearby **and never oversells**, even when hundreds of people buy the last units at the same moment.

> **Headline result:** 500 concurrent buyers race for the last 50 units. Exactly 50 orders succeed, 450 get `409 out_of_stock`, and stock ends at 0. This runs as a test on every change.

[![CI](https://github.com/katrine-daniel/stockpulse/actions/workflows/ci.yml/badge.svg)](https://github.com/katrine-daniel/stockpulse/actions/workflows/ci.yml)

## Run it

Needs Node.js 24 or newer. No Docker, no database server, no accounts. It uses Node's built-in SQLite and creates dummy data on first start.

```bash
npm install
npm start          # open http://localhost:4000 for the live dashboard
npm test           # 9 tests, including the 500-buyer race
npm run seed       # reset the dummy data
```

## Live dashboard

Open `http://localhost:4000` after `npm start`:

- **Where can I buy it?** Pick a product and click the Bengaluru map where you are. The closest stores with stock are listed, with how fresh each number is. Dot size shows stock.
- **Stock across the network.** A store × product heatmap. Cells flash red on a sale and green on a restock, pushed live from the server.
- **The 50-unit race.** Sets one item to 50 units, then fires 500 orders from the browser at once. Watch exactly 50 succeed.
- **Simulate shoppers.** Random orders and restocks across all stores, so the dashboard looks like a busy evening.
- **Oversold counter.** Always 0. If it ever isn't, something is broken.

## Architecture

```mermaid
flowchart LR
  B[Browser dashboard] -- REST --> API[Fastify API]
  API -- atomic UPDATE in a transaction --> DB[(SQLite)]
  API -- publish change --> BUS[In-process event bus]
  BUS -- Server-Sent Events --> B
```

## API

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

## Design decisions

**One conditional UPDATE instead of read-then-write.** Stock is decremented with
`UPDATE inventory SET qty = qty - ? WHERE ... AND qty >= ?`. If it changes 0 rows, there wasn't enough stock. Reading the quantity first and then writing it leaves a gap where two buyers both see "1 left". This approach has no such gap, and it works the same way on Postgres.

**All-or-nothing orders.** All items in an order are decremented inside one transaction. If any item is short, the whole order rolls back.

**Idempotency keys.** Mobile networks retry requests. Each order needs an `Idempotency-Key`, and the first response is stored. A retry with the same key gets the same answer instead of a second order. Reusing a key with a different order body returns `422`.

**Freshness on every answer.** Availability includes `lastUpdated` and a `version`, so an app can show "updated 2 min ago" instead of pretending stale stock is live.

**Server-Sent Events instead of WebSockets.** Stock updates only flow from server to browser, so one-way SSE is enough. It runs over plain HTTP, reconnects on its own and needs no extra library.

**Money as integers.** Prices are stored in paise, so there are no floating-point rounding errors.

## What changes at 100x scale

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
