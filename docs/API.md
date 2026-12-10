# StockPulse API reference

Base URL: `http://localhost:3000` locally, or your Render URL in production.
All stores, products and stock are **sample demo data** (5 fictional Gurgaon stores, 30 products).

Interactive OpenAPI docs (Swagger UI), generated from the same JSON schemas that validate requests, are served by the API at **`/docs`**; the OpenAPI 3 document is at `/docs/json`. The API behaves the same on SQLite (local) and PostgreSQL (production).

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
| 400 | Invalid input: `validation_error`, `invalid_json`, `missing_idempotency_key`, `missing_client_id`, `invalid_body`, `invalid_location`. Unknown body or query fields are rejected (`validation_error`), not silently ignored; routes without query parameters reject any. |
| 401 | `unauthorized`: missing, invalid or expired sign-in token · `invalid_credentials`: wrong email or password |
| 403 | `forbidden`: signed in, but the account doesn't manage that store |
| 404 | `not_found`: unknown product, store, inventory row, reservation or route |
| 409 | `insufficient_stock`, `version_conflict`, `not_cancellable`, `invalid_transition` |
| 413 / 415 | `payload_too_large` (bodies over 32 KB) / `unsupported_media_type` (send JSON) |
| 422 | `idempotency_key_reused`: same key, different request |
| 429 | `rate_limited`: too many requests from your IP; wait `Retry-After` seconds (also in `details.retryAfterSeconds`) |
| 500 / 503 | `internal_error` (generic message plus `details.requestId`; never a stack trace or SQL) / `database_unavailable` |

**Headers**

| Header | Used by | Meaning |
|---|---|---|
| `Idempotency-Key` | `POST /api/reservations` (required) | 8–100 letters, digits or `_ . : -`. Kept for 24 hours. Retrying with the same key returns the first answer (`Idempotent-Replayed: true`) instead of reserving twice. |
| `X-Client-Id` | reservations, notifications | 8–64 letters, digits or dashes identifying a browser. Marks "my" reservations and owns alerts. Not authentication. |
| `Authorization` | retailer actions | `Bearer <token>` from `POST /api/auth/login`. Required by `PATCH /api/inventory/:id` and `PATCH /api/reservations/:id`; accepted by `DELETE /api/reservations/:id`; on `GET /api/reservations` it unlocks customer details for the account's stores (an invalid token there just gives the public view). |

**Response headers.** Every response carries `X-Request-Id` (a random id; a 500 returns the same id in `details.requestId`, and the server logs the full error under it) and these security headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'` (the API only returns JSON), `Cross-Origin-Opener-Policy: same-origin`, and `Strict-Transport-Security` over HTTPS. Sign-in responses add `Cache-Control: no-store`.

**Rate limits** (per client IP, in memory; configurable, see the README):

| Route | Default limit |
|---|---|
| `POST /api/auth/login` | 10 per 10 minutes |
| `POST /api/reservations` | 20 per minute |
| `POST /api/notifications` | 20 per minute |
| every other route | 300 per minute |
| `GET /health` | not limited |

Responses include `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-RateLimit-Reset`. Over the limit:

```json
{ "error": { "code": "rate_limited", "message": "Too many requests. Please wait 52 seconds and try again.", "details": { "limit": 20, "retryAfterSeconds": 52 } } }
```

with status 429 and a `Retry-After` header.

CORS allows the origins in `CORS_ORIGINS` (default: localhost:5173 and https://katrine-daniel.github.io).

Expired pickup holds are released before every `/api/*` request and every 30 seconds in the background.

**Text input.** Free-text fields (`customer` max 40, `pickupSlot` max 60, `note` max 120 characters) may not contain control characters (such as line breaks) or `<` `>`; they are trimmed before saving. `email` must look like an email address.

**Data retention.** A cleanup job runs when the server starts and then every hour, in one transaction, and logs how many rows it removed: idempotency keys older than 24 hours, stock movements older than 90 days, and cancelled or expired reservations (with their items) closed more than 30 days ago. Open and completed reservations are kept.

---

## System

### `GET /health`
`{ status: "ok", database: "ok", databaseType: "sqlite" | "postgres", schemaVersion, version, dataKind: "sample", seededAt, uptimeSeconds }`. `databaseType` says which database is in use; the connection URL is never shown. 503 if the database can't be queried. Used as Render's health check.

### `GET /`
Name, version, short description, a link to `/docs` and the list of endpoints.

### `GET /docs` · `GET /docs/json`
OpenAPI docs (Swagger UI) and the OpenAPI 3 document. Signed-in routes are marked with the `bearerAuth` scheme. The page gets its own Content-Security-Policy (same-origin scripts only); every other response keeps the strict API policy.

## Sign-in (retailers and admins)

Shoppers never sign in. Stock changes and pickup order updates need a retailer or admin account:

| Role | May change |
|---|---|
| `admin` | every store |
| `retailer` | only its own store (`storeId`); other stores get 403 `forbidden` |

Passwords are stored only as scrypt hashes with a random salt per user. Tokens are signed with HMAC-SHA256 using `AUTH_SECRET` and expire after `TOKEN_TTL_MINUTES` (default 120). If `AUTH_SECRET` is not set, the server makes a random one at startup (and logs a warning), so sign-ins end on every restart.

**Demo accounts (demo only).** The sample database has one admin and one retailer per store, all with the password from `DEMO_PASSWORD` (default `stockpulse-demo`): `admin@stockpulse.demo`, `retailer.s1@stockpulse.demo` … `retailer.s5@stockpulse.demo`. They are public on purpose so anyone can try the dashboard; they only exist in the sample data.

### `POST /api/auth/login`
Body: `{ "email": "retailer.s1@stockpulse.demo", "password": "stockpulse-demo" }`.

- **200** `{ token, tokenType: "Bearer", expiresAt, user: { id, email, role, storeId } }` (`storeId` is `null` for an admin)
- **401** `invalid_credentials` with the same message for a wrong password and an unknown email

```bash
curl -X POST http://localhost:3000/api/auth/login -H "Content-Type: application/json" \
  -d '{"email":"retailer.s1@stockpulse.demo","password":"stockpulse-demo"}'
```

### `GET /api/auth/me`
Header `Authorization: Bearer <token>`. Returns the signed-in user, or 401 `unauthorized` if the token is missing, changed or expired.

## Products

### `GET /api/products?category=dairy-eggs`
All products (optionally one category), each with `totalQty` and `storesInStock`.

### `GET /api/products/search`
| Query | Type | |
|---|---|---|
| `q` | string ≤100 | Words matched in name, brand, category and description (all words must match, up to 5). Hindi/Hinglish aliases and one-letter typos also match (see below) |
| `category` | string | e.g. `fruits-veg`, `dairy-eggs`, `bakery`, `staples`, `snacks-drinks`, `personal-care`, `household` |
| `inStock` | boolean | Only products with stock somewhere |
| `lat`, `lng` | number | Shopper location; adds `distanceKm` and sorts by the nearest store with stock |
| `sort` | `relevance` \| `nearest` \| `price-asc` \| `price-desc` \| `name` | Default `relevance` with `q`, otherwise `nearest` |
| `limit` | 1–100 | Default 50 |

Each result: `{ product, nearest: { storeId, qty, updatedAt, distanceKm } | null, storesInStock, totalQty, match }`.

`match` is `null` for a plain text match. Otherwise it says how the product was found:
- `{ "alias": { "word": "doodh", "means": "milk" } }`: a Hindi/Hinglish word mapped to the English product word (doodh/dudh → milk, tamatar → tomato, anda → egg, atta, chawal → rice, pyaz/kanda → onion, kela → banana, seb → apple, dahi → curd/yogurt, chai → tea, makhan → butter, paneer → cheese, namak → salt, gajar, palak, santra, aam, badam, sarson, tel…). The full list is `SYNONYMS` in `web/src/state/search.ts`, shared with the offline demo.
- `{ "typo": { "word": "tomatos", "fixed": "tomatoes" } }`: a word of 5+ letters one edit away (a letter added, removed or changed, or two neighbours swapped) from a word in the product's name, brand or category.

Relevance (`sort=relevance`, the default with `q`): the first word decides (name starts with it, name contains it, other text, typo), the other words break ties, then the nearest store. `%` and `_` are ordinary characters.

`meta`: `{ count, query, didYouMean }`. When nothing matches the words (not when a filter hid the matches), `didYouMean` is a corrected query that does find products, else `null`:

```json
{ "data": [], "meta": { "count": 0, "query": "mlik", "didYouMean": "milk" } }
```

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
Needs `Authorization: Bearer <token>` for an admin or the store's retailer (401 / 403 otherwise).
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

- **201** with the reservation: `{ id, pickupCode, storeId, customer, items, total, status: "Reserved", createdAt, expiresAt, mine, redacted: false }`
- **409** `insufficient_stock` with `details.available`. All lines or none: a multi-item reservation never half-applies.
- Every line is a conditional `UPDATE inventory SET qty = qty - ? WHERE ... AND qty >= ?` inside one transaction, so stock can't be oversold (tested with 500 simultaneous requests for 50 units).
- Holds expire after `HOLD_MINUTES` (default 120) and their units return to the shelf.

```bash
curl -X POST http://localhost:3000/api/reservations \
  -H "Content-Type: application/json" -H "Idempotency-Key: 4f1c2a9e-reserve-1" \
  -d '{"storeId":"s3","productId":"p13","qty":1,"customer":"Riya"}'
```

### Who sees what
Reservations are shown in full (customer name and pickup code) only to the shopper who made it (same `X-Client-Id`) and to a signed-in admin or retailer of its store. Everyone else, including the live event stream, gets the public view with `"redacted": true`: the name shortened to its first letter (`"R***"`) and the pickup code hidden (`"SP-****"`). Stock, items, status and times stay visible. The browser's client id is never returned to anyone.

### `GET /api/reservations?mine=true&storeId=&status=open&limit=200`
`status`: `open` (Reserved + Ready), `Reserved`, `Ready`, `Completed`, `Cancelled`, `Expired`. `mine=true` needs `X-Client-Id`. Each row follows the rules above.

### `GET /api/reservations/:id`
Follows the rules above.

### `PATCH /api/reservations/:id`
`{ "status": "Ready" }` or `{ "status": "Completed" }`. Retailer action: needs `Authorization: Bearer <token>` for an admin or the store's retailer (401 / 403 otherwise). Other transitions get 409 `invalid_transition`.

### `DELETE /api/reservations/:id`
Cancels an open reservation and restores its stock exactly once. Allowed for the shopper who made it (same `X-Client-Id`) or with a token for an admin or the store's retailer; anyone else gets 401 (no token) or 403 (another store). Cancelling a completed, cancelled or expired one gets 409 `not_cancellable`.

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
- `{ "type": "reservation", "reservation": {...} }`: always the public view (see [Who sees what](#who-sees-what)); a signed-in retailer fetches the full one with `GET /api/reservations/:id`
- `{ "type": "notification", "notification": {...} }`: only to the matching `clientId`
