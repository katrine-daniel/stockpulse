# StockPulse API reference

Base URL: `http://localhost:3000` locally, or your Render URL in production.
All stores, products and stock are **sample demo data** (5 fictional Gurgaon stores, 30 products).

## Conventions

**Success**

```json
{ "data": { ... }, "meta": { "count": 30 } }
```

**Error** (every error, including validation and unknown routes)

```json
{ "error": { "code": "insufficient_stock", "message": "Only 0 left of p13 at s1.", "details": { "available": 0 } } }
```

| Status | When |
|---|---|
| 200 / 201 / 204 | OK / created / deleted |
| 400 | Invalid input: `validation_error`, `invalid_json`, `missing_idempotency_key`, `missing_client_id`, `invalid_body`, `invalid_location` |
| 404 | `not_found`: unknown product, store, inventory row, reservation or route |
| 409 | `insufficient_stock`, `version_conflict`, `not_cancellable`, `invalid_transition` |
| 422 | `idempotency_key_reused`: same key, different request |
| 500 / 503 | `internal_error` / `database_unavailable` |

**Headers**

| Header | Used by | Meaning |
|---|---|---|
| `Idempotency-Key` | `POST /api/reservations` (required) | 8–100 chars. Retrying with the same key returns the first answer (`Idempotent-Replayed: true`) instead of reserving twice. |
| `X-Client-Id` | reservations, notifications | 8–64 letters, digits or dashes identifying a browser. Marks "my" reservations and owns alerts. Not authentication. |

CORS allows the origins in `CORS_ORIGINS` (default: localhost:5173 and https://katrine-daniel.github.io).

Expired pickup holds are released before every `/api/*` request and every 30 seconds in the background.

---

## System

### `GET /health`
`{ status: "ok", database: "ok", schemaVersion, dataKind: "sample", seededAt, uptimeSeconds }`. 503 if the database can't be queried. Used as Render's health check.

### `GET /`
Name, short description and the list of endpoints.

## Products

### `GET /api/products?category=dairy-eggs`
All products (optionally one category), each with `totalQty` and `storesInStock`.

### `GET /api/products/search`
| Query | Type | |
|---|---|---|
| `q` | string ≤100 | Words matched in name, brand, category and description (all words must match) |
| `category` | string | e.g. `fruits-veg`, `dairy-eggs`, `bakery`, `staples`, `snacks-drinks`, `personal-care`, `household` |
| `inStock` | boolean | Only products with stock somewhere |
| `lat`, `lng` | number | Shopper location; adds `distanceKm` and sorts by the nearest store with stock |
| `sort` | `relevance` \| `nearest` \| `price-asc` \| `price-desc` \| `name` | Default `relevance` with `q`, otherwise `nearest` |
| `limit` | 1–100 | Default 50 |

Each result: `{ product, nearest: { storeId, qty, updatedAt, distanceKm } | null, storesInStock, totalQty }`.

```bash
curl "http://localhost:3000/api/products/search?q=milk&lat=28.4521&lng=77.0726"
```

### `GET /api/products/:id?lat=&lng=`
Product plus `availability`: one row per store with `inventoryId`, `qty`, `updatedAt`, `distanceKm`.

## Stores

### `GET /api/stores?lat=&lng=`
Stores with `distanceKm`, `itemsInStock`, `unitsOnHand`, `lastUpdate`, `sample: true`.

### `GET /api/stores/:id`
Store plus its 30 inventory rows.

## Inventory

### `GET /api/inventory?storeId=&productId=`
Inventory rows: `{ id, storeId, productId, qty, version, updatedAt }`.

### `GET /api/inventory/:productId`
The product's row at every store.

### `PATCH /api/inventory/:id`
Body: exactly one of
- `{ "qty": 12 }`: set the count (recorded as an `adjustment`)
- `{ "delta": 20, "reason": "restock" }`: change it (`reason`: `restock` | `adjustment` | `sale`)

Optional: `note` (≤120 chars), `expectedVersion` (optimistic locking: 409 `version_conflict` if the row changed).
Stock can't go below zero (409 `insufficient_stock`). Returns `{ inventory, movement }` and pushes an SSE event. A restock fires waiting back-in-stock alerts.

### `GET /api/movements?productId=&storeId=&days=7&limit=1000`
Stock change history, newest first: `sale`, `restock`, `adjustment`, `reservation`, `release`.

## Reservations

### `POST /api/reservations`
Headers: `Idempotency-Key` (required), `X-Client-Id` (optional).
Body: `{ "storeId": "s3", "productId": "p13", "qty": 1, "customer": "Riya", "pickupSlot": "Today, 6 pm – 7 pm" }`
or several products: `{ "storeId": "s3", "items": [{ "productId": "p13", "qty": 1 }, { "productId": "p01", "qty": 2 }] }`.
Max 5 units per product.

- **201** with the reservation: `{ id, pickupCode, storeId, customer, items, total, status: "Reserved", createdAt, expiresAt, mine }`
- **409** `insufficient_stock` with `details.available`. All lines or none: a multi-item reservation never half-applies.
- Every line is a conditional `UPDATE inventory SET qty = qty - ? WHERE ... AND qty >= ?` inside one transaction, so stock can't be oversold (tested with 500 simultaneous requests for 50 units).
- Holds expire after `HOLD_MINUTES` (default 120) and their units return to the shelf.

```bash
curl -X POST http://localhost:3000/api/reservations \
  -H "Content-Type: application/json" -H "Idempotency-Key: 4f1c2a9e-reserve-1" \
  -d '{"storeId":"s3","productId":"p13","qty":1,"customer":"Riya"}'
```

### `GET /api/reservations?mine=true&storeId=&status=open&limit=200`
`status`: `open` (Reserved + Ready), `Reserved`, `Ready`, `Completed`, `Cancelled`, `Expired`. `mine=true` needs `X-Client-Id`.

### `GET /api/reservations/:id`

### `PATCH /api/reservations/:id`
`{ "status": "Ready" }` or `{ "status": "Completed" }` (retailer actions). Other transitions get 409 `invalid_transition`.

### `DELETE /api/reservations/:id`
Cancels an open reservation and restores its stock exactly once. Cancelling a completed, cancelled or expired one gets 409 `not_cancellable`.

## Notifications (back-in-stock alerts)

All need `X-Client-Id`.

- `GET /api/notifications`: this browser's alerts
- `POST /api/notifications` `{ "productId": "p08" }`: 201. If it's already in stock somewhere, it's notified straight away.
- `DELETE /api/notifications/:id`: 204

## Analytics

### `GET /api/analytics?storeId=s1|all`
Calculated from the database on each request:
`kpis` (products, units, inventoryValue, lowStock, outOfStock, pendingReservations, readyReservations), `health`, `salesByDay` (7 days of units sold, restocked and revenue), `weekRevenue`, `weekUnits`, `topProducts`, `restock` (recommendations: days of cover from the last 7 days of sales and a quantity that covers a week), `valueByCategory`.

### `GET /api/analytics/stockouts?storeId=s1|all`
Every out-of-stock store × product with `since`, `perDay` (recent sales rate) and estimated lost units and revenue, plus totals. These are estimates.

## Live updates

### `GET /api/events?clientId=...`
Server-Sent Events. Each message is JSON:
- `{ "type": "inventory", "inventory": {...}, "movement": {...} }`
- `{ "type": "reservation", "reservation": {...} }`
- `{ "type": "notification", "notification": {...} }`: only to the matching `clientId`
