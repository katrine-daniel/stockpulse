# StockPulse

**Know it's in stock before you go.** StockPulse answers a simple question: *why do shoppers visit stores only to find items unavailable?* It shows which nearby stores actually have a product, lets shoppers hold it for pickup, gives retailers one view of every shelf, and measures what stockouts cost.

[![CI](https://github.com/katrine-daniel/stockpulse/actions/workflows/ci.yml/badge.svg)](https://github.com/katrine-daniel/stockpulse/actions/workflows/ci.yml)
[![Deploy](https://github.com/katrine-daniel/stockpulse/actions/workflows/pages.yml/badge.svg)](https://github.com/katrine-daniel/stockpulse/actions/workflows/pages.yml)

**[▶ Live demo](https://katrine-daniel.github.io/stockpulse/)** · React frontend on GitHub Pages. It talks to the API when one is deployed (see [Deployment (free)](#deployment-free)); otherwise it runs an offline demo and says so.

> **About the data.** All stores, products, stock levels, reservations and sales history are **sample demo data**: 5 fictional stores in Gurgaon and 30 products. Inventory changes, reservations, cancellations, expiries, alerts and analytics are **real behaviour**: they read and write the database (or, in the offline demo, your browser). Nothing is connected to a real retailer.

| Shopper app | Stores |
|---|---|
| ![Shopper app](docs/screenshots/shop.png) | ![Stores with map](docs/screenshots/stores.png) |
| **Retailer dashboard** | **Stockout impact simulator** |
| ![Retailer dashboard](docs/screenshots/retailer.png) | ![Simulator](docs/screenshots/simulator.png) |

## Highlights

- **Full stack, end to end**: React 19 + TypeScript + Tailwind frontend, Fastify 5 REST API with JSON-schema validation, live updates over Server-Sent Events, OpenAPI docs at `/docs`.
- **Two databases, one codebase**: SQLite for local development and tests (zero setup), PostgreSQL in production (a free Neon or Supabase database). The same SQL and the same test suite run on both; CI tests both.
- **Never oversells**: 500 simultaneous reservations for 50 units → exactly 50 succeed, on SQLite and on PostgreSQL. Idempotency keys make retries safe; holds expire and release stock exactly once.
- **Secure by default**: scrypt-hashed passwords, HMAC-signed expiring tokens, role-based access (admin / store retailer), rate limits, strict security headers, 500s that never leak internals, customer details hidden from the public.
- **Smart search**: Hindi/English aliases (doodh → milk), one-letter typo tolerance and "did you mean …?", shared by the API and the offline demo.
- **Works without a backend**: if the API is missing or asleep, the site falls back to an offline demo and says so.
- **Production-ready setup that costs nothing**: GitHub Pages + Render free web service + free PostgreSQL; CI with lint, type-check, 176 tests and a production build gates every deploy.

## Contents
[Highlights](#highlights) · [Architecture](#architecture) · [Tech stack](#tech-stack) · [Features](#features) · [Run it locally](#run-it-locally) · [API](#api) · [Database](#database) · [Environment variables](#environment-variables) · [Deployment (free)](#deployment-free) · [Testing](#testing) · [Known limitations](#known-limitations) · [Changelog](CHANGELOG.md)

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI[React + TypeScript + Tailwind<br/>GitHub Pages]
  end
  subgraph Render["Render (free web service)"]
    API[Fastify REST API<br/>validation · CORS · errors]
    SVC[Services<br/>reservations · inventory · alerts]
    LOGIC[Shared logic module<br/>analytics · restock maths]
  end
  DB[(PostgreSQL<br/>Neon or Supabase, free<br/>SQLite locally)]
  UI -- "REST (fetch)" --> API
  API -- "Server-Sent Events" --> UI
  API --> SVC --> DB
  API --> LOGIC
  SVC -. snapshot .-> LOGIC
```

- **One source of business rules.** `web/src/state/logic.ts` holds the analytics, restock and freshness rules. The API uses it on database data; the offline demo uses it on browser data. The seed data in `web/src/data` is shared too, so both show the same stores and products.
- **No overselling.** Every reservation line is one conditional `UPDATE ... WHERE qty >= ?` inside a transaction, so a reservation takes all its units or none, and stock can't go below zero (there's also a `CHECK (qty >= 0)` constraint). On PostgreSQL the row lock taken by that UPDATE makes concurrent requests wait their turn.
- **One database interface.** `src/db/` exposes a small async interface (`all`, `get`, `run`, `exec`, `transaction`) with a SQLite adapter and a PostgreSQL adapter; `DATABASE_URL` picks PostgreSQL, otherwise SQLite at `DB_PATH`.
- **Idempotent writes.** `POST /api/reservations` needs an `Idempotency-Key`; retries return the first answer.
- **Live updates.** Stock changes, reservations and alerts are pushed to open browsers over Server-Sent Events.
- **Offline fallback.** If no API is configured or it can't be reached, the frontend runs on local sample data and shows an "Offline demo" banner instead of breaking.

## Tech stack

| Layer | |
|---|---|
| Frontend | React 19, TypeScript, Tailwind CSS 4, Vite, Lucide icons, hand-built SVG charts; less-visited pages are code-split and loaded on demand |
| Backend | Node.js 24, Fastify 5 (JSON-schema validation), `@fastify/cors`, `@fastify/rate-limit`, Server-Sent Events, OpenAPI via `@fastify/swagger` + `@fastify/swagger-ui` |
| Database | PostgreSQL in production (`pg` connection pool, SSL); SQLite via Node's built-in `node:sqlite` for local development and tests; numbered migrations for both |
| Tests | 176 in total. `node:test` (142): API, auth, privacy, security, end-to-end flows, configuration, database adapters, search and logic, run on SQLite and, in CI, on PostgreSQL too; Vitest + Testing Library + jsdom for the React app (34) |
| Quality | ESLint (flat config, typescript-eslint, React hooks rules), strict TypeScript; CI fails on any lint, type or test error |
| Hosting (free) | GitHub Pages (frontend), Render free web service (API, `render.yaml`), Neon or Supabase free PostgreSQL |

No external API keys or paid services. Local development needs no account or database server.

## Features

**Shopper app** (landing page)
- Search with suggestions from `GET /api/products/search`, categories, "in stock only", sorting, Gurgaon locality picker
- **Smarter search**: Hindi/Hinglish names (doodh → milk, tamatar → tomatoes, anda → eggs, chawal → rice, kela → bananas, dahi → yogurt, makhan → butter…) and one-letter typos ("tomatos", "yoghrt") still find the product; suggestions show the alias that matched ("doodh → Toned Milk"); no results offer "did you mean …?", popular products and Clear filters. One shared module (`web/src/state/search.ts`) drives both the API and the offline demo
- Product cards: photo, price, In stock / Low stock / Out of stock, quantity, nearest store, distance, **freshness** of the count, Reserve for pickup
- Product page with stock at every store and in-stock alternatives
- **Reservations**: choose store and quantity, get a pickup code and a 2-hour countdown; cancel any time; unavailable stock is handled with a clear message and a suggested store
- Back-in-stock alerts that fire when a store restocks; **Pickups** page with active, past and expired holds

**Stores**: list and schematic map, distance, opening hours with open/closed status, stock on hand, last update, Directions (opens Google Maps), "check stock of" any product.

**Retailer sign-in**: with the API, the Retailer page asks for a sign-in. An **admin** manages every store; a **retailer** account manages one store, and the store picker only shows that store. Passwords are scrypt-hashed, tokens are HMAC-signed and expire; the token is kept in `sessionStorage` (this tab only). Demo accounts are listed on the sign-in card, clearly marked **demo only** (see [Demo accounts](#demo-accounts)). The offline demo needs no sign-in.

**Privacy and data retention**: customer names and pickup codes are shown only to the shopper who reserved and to a retailer or admin of that store; everyone else (and the live stream) sees `R***` and `SP-****`, and browser ids are never returned. Unknown request fields are rejected and free text is checked and trimmed. A cleanup job removes idempotency keys after 24 hours, stock movements after 90 days and cancelled or expired reservations after 30 days.

**API security**: per-IP rate limits (stricter on sign-in, reservations and alerts; `429 rate_limited` with `Retry-After`), security headers on every response (`nosniff`, no framing, a strict Content-Security-Policy, HSTS over HTTPS), request ids, and 500 responses that never include stack traces or SQL: the details are logged on the server under the request id the client receives.

**Retailer dashboard**: total products, total inventory, low-stock items, pending reservations; sales and stock chart with weekly revenue; restock recommendations from sales speed; current stockouts with estimated missed sales; inventory table with inline editing, +20 restock and a per-product history panel; recent orders (mark ready, complete, cancel); top sellers, shelf health, value by category.

**Stockout impact simulator**: pick a product and set stores, inventory, demand and units per shopper. The same crowd runs with stale counts and with live counts; it compares fulfilment, missed customers, lost sales, revenue lost and wasted trips. It's a what-if model in the browser (`web/src/lib/simulator.ts`) and doesn't change stock.

## Run it locally

Needs **Node.js 24 or newer**. Nothing else: no Docker, no database server, no keys.

```bash
git clone https://github.com/katrine-daniel/stockpulse.git
cd stockpulse
npm install
npm run dev
```

`npm run dev` starts both:
- API on **http://localhost:3000** (creates `data/stockpulse.db` and seeds sample data on first start)
- Web app on **http://localhost:5173** (talks to the API; the header shows "Live API · sample data")

If port 3000 is already used by another app, pick another port for both sides:

```bash
# macOS / Linux
PORT=3100 VITE_API_URL=http://localhost:3100 npm run dev
# Windows PowerShell
$env:PORT=3100; $env:VITE_API_URL="http://localhost:3100"; npm run dev
```

Other commands:

| Command | |
|---|---|
| `npm run dev:api` / `npm run dev:web` | Run one side only |
| `npm run db:setup` | Create the schema and seed only if the database is empty (SQLite, or PostgreSQL when `DATABASE_URL` is set) |
| `npm run db:seed` | Wipe the database and re-seed the sample data |
| `npm start` | Production API server |
| `npm run build` / `npm run preview` | Build / preview the web app (`dist/`) |
| `npm run typecheck` | TypeScript for the web app and the server |
| `npm run lint` | ESLint for everything (fails on any warning) |
| `npm test` | All tests (API, logic and frontend) |
| `npm run test:api` / `npm run test:web` | API and logic tests (`node:test`) / frontend tests (Vitest) |

## API

Full reference with examples: **[docs/API.md](docs/API.md)**. Interactive OpenAPI docs, generated from the route schemas: **`/docs`** on any running API (e.g. http://localhost:3000/docs; the raw spec is at `/docs/json`). Every response is `{ "data": ... }` or `{ "error": { "code", "message", "details" } }`.

| Method | Path | |
|---|---|---|
| GET | `/health` | Database check, database type (`sqlite` or `postgres`), schema version, seed time |
| GET | `/docs` | OpenAPI (Swagger UI) |
| GET | `/api/products` | All products with total stock |
| GET | `/api/products/search` | `q`, `category`, `inStock`, `lat`/`lng`, `sort`, `limit` |
| GET | `/api/products/:id` | Product with stock at every store |
| GET | `/api/stores` · `/api/stores/:id` | Stores with distance and stock summary · one store with its inventory |
| GET | `/api/inventory` · `/api/inventory/:productId` | Inventory rows |
| POST | `/api/auth/login` | Email + password → signed token (retailers and admins) |
| GET | `/api/auth/me` | The signed-in user |
| PATCH | `/api/inventory/:id` | 🔒 `{ qty }` or `{ delta, reason }`, optional `expectedVersion` |
| GET | `/api/movements` | Stock change history |
| POST | `/api/reservations` | Needs `Idempotency-Key`; 201, or 409 when stock is short |
| GET | `/api/reservations` · `/api/reservations/:id` | List (`mine`, `storeId`, `status`) · one |
| PATCH | `/api/reservations/:id` | 🔒 `{ status: "Ready" | "Completed" }` |
| DELETE | `/api/reservations/:id` | Cancel and restore stock (the shopper who made it, or 🔒 the store's retailer / admin) |
| GET/POST/DELETE | `/api/notifications` | Back-in-stock alerts (needs `X-Client-Id`) |
| GET | `/api/analytics` · `/api/analytics/stockouts` | KPIs, sales, restock recommendations · stockouts with estimated lost sales |
| GET | `/api/events` | Server-Sent Events |

🔒 = needs `Authorization: Bearer <token>`. A retailer may only act on their own store (403 otherwise); an admin may act on all.

### Demo accounts

**Demo only.** These public sample logins exist so anyone can try the retailer dashboard. They are created with the sample data (`npm run db:setup`, `npm run db:seed`, or on server start).

| Email | Role | Stores |
|---|---|---|
| `admin@stockpulse.demo` | admin | all |
| `retailer.s1@stockpulse.demo` … `retailer.s5@stockpulse.demo` | retailer | one each (s1–s5) |

Password for all: `stockpulse-demo` (set `DEMO_PASSWORD` to change it; the sign-in card shows the default).

## Database

**PostgreSQL** when `DATABASE_URL` is set (production), otherwise a **SQLite** file at `DB_PATH` (local development and tests). Both adapters live in `src/db/` and run the same SQL: `?` placeholders (turned into `$1, $2 …` for PostgreSQL), `RETURNING` instead of last-insert ids, `ON CONFLICT DO NOTHING`, `CASE WHEN` instead of boolean sums, and no SQLite pragmas outside the SQLite adapter.

Migrations are numbered and append-only. SQLite tracks them with `PRAGMA user_version` (`src/db/sqlite.ts`, unchanged since Day 1, so existing local databases keep their data); PostgreSQL uses the same schema in PostgreSQL types (identity ids, `DOUBLE PRECISION`, text in the "C" collation so it sorts like SQLite) tracked in a `schema_migrations` table, applied under an advisory lock (`src/db/postgres.ts`). Timestamps are ISO-8601 UTC text on both. The server seeds sample data only when the database is empty; `npm run db:seed` resets it.

| Table | Purpose |
|---|---|
| `stores` | 5 sample stores: name, area, address, lat/lng, opening hours |
| `products` | 30 products: SKU, brand, category, price, MRP, reorder level |
| `inventory` | One row per store × product: `qty` (`CHECK qty >= 0`), `version`, `updated_at` |
| `reservations` | Pickup holds: code, store, customer, client id, status, `expires_at` |
| `reservation_items` | Products and quantities in each reservation |
| `idempotency_keys` | First response per key, so retries can't double-book |
| `movements` | Every stock change: sale, restock, adjustment, reservation, release |
| `notifications` | Back-in-stock alerts per browser |
| `meta` | Seed time and data kind (`sample`) |
| `users` | Retailer and admin accounts: email, scrypt password hash, role, store (migration 2) |

Migration 3 adds indexes for the cleanup job. Old data is removed automatically (see [Privacy and data retention](#features)): idempotency keys after 24 h, movements after 90 days, cancelled/expired reservations after 30 days.

## Environment variables

**API** (`.env`, see [.env.example](.env.example); all optional)

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | Render sets this automatically |
| `HOST` | `0.0.0.0` | |
| `DB_PATH` | `data/stockpulse.db` | SQLite file, used when `DATABASE_URL` is empty |
| `DATABASE_URL` | empty (SQLite) | PostgreSQL connection string, e.g. from Neon or Supabase (`postgresql://user:password@host/db?sslmode=require`). Contains a password: set it in Render, never commit it. Errors never print it |
| `CORS_ORIGINS` | localhost:5173, GitHub Pages | Comma-separated |
| `HOLD_MINUTES` | `120` | Reservation hold time |
| `SEED_ON_START` | `true` | Seed sample data when the database is empty, and create the demo accounts |
| `AUTH_SECRET` | random per start | Signs sign-in tokens. At least 32 characters. Set it in production (Render generates one); without it, sign-ins end on every restart |
| `TOKEN_TTL_MINUTES` | `120` | How long a sign-in lasts |
| `DEMO_PASSWORD` | `stockpulse-demo` | Password of the public demo accounts (demo only, not a secret) |
| `RATE_LIMIT_GLOBAL` | `300` | Requests per minute per IP, all routes except `/health`. `0` turns it off |
| `RATE_LIMIT_WRITES` | `20` | `POST /api/reservations` and `POST /api/notifications`, each per minute per IP |
| `RATE_LIMIT_LOGIN` | `10` | `POST /api/auth/login` per 10 minutes per IP |
| `TRUST_PROXY` | `false` | `true` behind a hosting proxy (Render) so limits and logs use the real client IP; or a comma-separated list of proxy IPs/CIDRs. Leave `false` when clients connect directly, or they could fake their IP |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent` |

The server checks every value at start-up. An invalid one (a port that isn't a number, a CORS entry with a path, `SEED_ON_START=yes` …) stops it at once with `Invalid configuration: <what is wrong>`, so a bad deploy fails fast instead of running with a surprising setting.

**Web app** (Vite, built into the JavaScript, so never put secrets here; see [web/.env.example](web/.env.example))

| Variable | Development (`npm run dev`) | Production build (`npm run build`, GitHub Pages) |
|---|---|---|
| `VITE_API_URL` | `http://localhost:3000` from `web/.env.development` (override it, e.g. `http://localhost:3100`) | The deployed API, **https only**, e.g. `https://stockpulse-api.onrender.com`; from the GitHub repository variable `VITE_API_URL`. Empty → offline demo |
| `VITE_BASE` | `/` | `/stockpulse/` (default); `/` to host at a domain root. Must start and end with `/` |

Both are checked when Vite starts ([scripts/web-env.ts](scripts/web-env.ts)): a production build fails on a malformed URL, an `http://` URL (browsers block it from an https page; only `localhost` is allowed, to preview a local API) or a bad base path, so CI catches a wrong repository variable before it reaches the live site.

## Deployment (free)

Everything runs on free plans; no card is needed for the setup below.

| Part | Where | Free plan |
|---|---|---|
| Frontend | GitHub Pages | built and deployed by GitHub Actions after CI passes |
| API | Render free web service | `render.yaml` Blueprint (`plan: free`, no disk) |
| Database | Neon free plan (recommended: scales to zero and wakes automatically) or Supabase free plan | any standard PostgreSQL URL works |

**Status:** the frontend is live at https://katrine-daniel.github.io/stockpulse/. Until the API is deployed and `VITE_API_URL` is set, it runs the offline demo.

### 1. Create a free PostgreSQL database

**Neon** (recommended)
1. Go to https://neon.com and sign up for the **Free** plan.
2. Create a project (any name, e.g. `stockpulse`; pick the region closest to your Render region, e.g. Singapore).
3. On the project dashboard click **Connect**, keep the default branch and database, and copy the **connection string**. It looks like `postgresql://user:password@ep-....aws.neon.tech/neondb?sslmode=require`.

**Or Supabase**
1. Go to https://supabase.com, sign up and create a project on the **Free** plan (choose a database password and a region).
2. Click **Connect** at the top of the project and copy a connection string (URI). Use the **Session pooler** string (Render's network may not reach the direct IPv6 address), replace `[YOUR-PASSWORD]` with your database password and add `?sslmode=require` if it isn't there.

Keep this string private: it contains the password.

### 2. Create the API on Render (free)
1. Go to https://dashboard.render.com and sign in with GitHub.
2. Click **New → Blueprint**, connect the `stockpulse` repository and confirm the `render.yaml` it finds. The service is `stockpulse-api` on the **Free** plan.
3. Render asks for `DATABASE_URL` (marked `sync: false`): paste the connection string from step 1. `AUTH_SECRET` is generated for you; the other values come from `render.yaml`.
4. Click **Apply** and wait for the first deploy (a few minutes). On start the API creates the tables, seeds the sample data (only into an empty database) and creates the demo accounts.

### 3. Check it
Open `https://<your-service>.onrender.com/health`. It should return `"status": "ok"` and `"databaseType": "postgres"` (it never shows the URL or password). `https://<your-service>.onrender.com/docs` shows the API docs.

### 4. Point the website at the API
1. On GitHub: **Settings → Secrets and variables → Actions → Variables → New repository variable**, name `VITE_API_URL`, value your Render URL, e.g. `https://stockpulse-api.onrender.com` (https, no trailing slash).
2. **Actions → Deploy web app to GitHub Pages → Run workflow** (or push any commit).
3. Open https://katrine-daniel.github.io/stockpulse/. The header should say it is connected to the StockPulse API.

`render.yaml` also sets `CORS_ORIGINS=https://katrine-daniel.github.io`, `NODE_VERSION=24`, `TRUST_PROXY=true` and the health check `/health`. The Pages workflow ([pages.yml](.github/workflows/pages.yml)) deploys only commits that passed CI, builds with base path `/stockpulse/` and reads `VITE_API_URL` from the repository variable.

### Free tier limitations

| Service | Limit (free plan) | What it means here |
|---|---|---|
| Render web service | Spins down after about 15 minutes without traffic; waking takes up to about a minute | The first visit after a quiet spell is slow. The app shows "Connecting…" and offers the offline demo meanwhile |
| Render web service | 750 free instance hours per month per workspace (a sleeping service uses none) | Enough for one service running all month |
| Render web service | No persistent disk: local files are lost on every restart and deploy | That's why the data lives in an external database |
| Neon | About 1 GB storage and 100 compute hours per project per month | Far more than the sample data needs |
| Neon | Compute suspends after 5 minutes idle and resumes automatically | A short extra delay on the first query after a pause |
| Supabase | About 500 MB database per project, 2 active projects | Plenty for the demo |
| Supabase | Paused after about a week of inactivity | Resume it from the Supabase dashboard; until then the API can't reach the database (`/health` returns 503) |

These figures can change: check the current pricing pages of [Render](https://render.com/pricing), [Neon](https://neon.com/pricing) and [Supabase](https://supabase.com/pricing). Keep-alive pingers are not recommended: they use up free hours and work against the providers' fair-use intent. A slow first request is the trade-off of a free setup.

## Testing

```bash
npm test          # 176 tests: npm run test:api (142) + npm run test:web (34), on SQLite, no services needed
npm run lint
npm run typecheck
npm run build
```

The API tests use SQLite in memory by default. With `TEST_DATABASE_URL` set to a PostgreSQL database, the same 142 tests run against PostgreSQL instead, each test database in its own throwaway schema (CI does this with a PostgreSQL 17 service container):

```bash
# e.g. with a local container: docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=test postgres:17
TEST_DATABASE_URL=postgresql://postgres:test@localhost:5432/postgres npm run test:api
```

`test/api.test.ts` (27 tests, a real database through Fastify) covers:
- product search, filters, distance sorting, wildcard safety, aliases and typos with the `match` field, `didYouMean`, relevance order
- inventory updates, validation, version conflicts, **stock never negative**
- successful reservations, insufficient stock, all-or-nothing multi-item orders
- **500 simultaneous requests for 50 units → exactly 50 succeed, stock ends at 0, no negative rows**
- **duplicate requests with one Idempotency-Key → one reservation**; key reuse → 422; failed attempts replayed
- cancellation restores stock exactly once; **expired holds** release stock; completed pickups can't be cancelled
- back-in-stock alerts, analytics from the database, CORS, error shapes (404, invalid JSON); `/health` reports the database type and never the URL; OpenAPI docs at `/docs`
- **data persists after a restart** and isn't re-seeded

`test/auth.test.ts` (13 tests) covers sign-in and roles:
- passwords are salted scrypt hashes, never stored in plain text; demo accounts are seeded idempotently
- login success, and the same generic 401 for a wrong password or unknown email
- missing, tampered, expired and foreign-secret tokens → 401
- 401 without a token, 403 for a retailer on another store, admin allowed everywhere; shoppers cancel their own reservations
- a SQLite database from before accounts existed upgrades and keeps its data

`test/privacy.test.ts` (13 tests) covers privacy and data hygiene:
- the public, other stores' retailers and bad tokens see `R***` / `SP-****`; the shopper, the store's retailer and admins see details; client ids never appear; the live stream only carries the public view
- unknown fields, control characters, markup, over-long text, malformed idempotency keys, emails and client ids are rejected; text is trimmed
- the background sweeper expires holds with no request and releases stock exactly once
- cleanup removes only old keys, movements and closed reservations (no orphaned items), uses indexes (query plans on SQLite, index presence on PostgreSQL) and runs at start

`test/security.test.ts` (19 tests) covers API security:
- 429 `rate_limited` with `Retry-After` for sign-in, reservations, alerts and the global limit; other IPs (also behind a trusted proxy) keep their own budget; `/health` is never limited
- security headers on 200, 400, 404, 429 and the live event stream; `no-store` on sign-in; HSTS only over HTTPS
- unknown query parameters, oversized bodies and non-JSON bodies are rejected with clear codes
- a real database failure returns a generic 500 with a request id, while the SQL error and stack are only in the server log

`test/config.test.ts` (8 tests): sensible defaults; every invalid server variable throws a message naming it; `DATABASE_URL` must be a PostgreSQL URL and a bad one is refused without repeating it; the server exits with a readable message and no stack trace; the web build accepts an empty or https `VITE_API_URL` and rejects http (outside localhost), malformed URLs and bad base paths.

`test/flows.test.ts` (3 tests) runs the critical journeys end to end through the real routes:
- retailer signs in → restocks (a shopper gets 401, another store's retailer 403) → the shopper sees the stock and search offers it → reserves → another shopper sees only the public view → the owner cancels → stock restored exactly once, and the movement log shows restock, reservation, release
- a back-in-stock alert fires on restock: received live on the real Server-Sent Events stream by the subscriber only, listed as notified after a reload, and not fired twice
- a pickup goes Reserved → Ready → Completed by the store's retailer (another store gets 403) and can't be cancelled afterwards

Frontend tests (`web/src/test/`, Vitest + Testing Library + jsdom, 34 tests) render the real app. Tests in "Live API" mode use a small fake API installed as `fetch` (`fakeApi.ts`), so no server is needed:
- `search.test.tsx`: results, suggestions (popular, products, categories, keyboard), aliases shown in suggestions ("doodh → Toned Milk"), typo tolerance, the empty state with "did you mean …?", popular products and "Clear filters", the in-stock filter
- `search-api.test.tsx`: in "Live API" mode the query goes to the API (relevance order) and the suggestion shows the alias
- `reserve.test.tsx` (offline demo): reserve and cancel, stock goes down, out-of-stock products can't be reserved, quantity limits (1 to 5, capped by stock)
- `reserve-api.test.tsx`: one POST with an `Idempotency-Key`, the server's pickup code, sold-out and partial-stock answers
- `retailer.test.tsx`: demo accounts labelled demo only, sign-in success (token in sessionStorage and sent with requests), wrong password, store-scoped picker, admin scope, sign-out, a 401 on an action signs out
- `lazy-pages.test.tsx`: the Retailer, Simulator, Stores and How-it-works pages show a loading skeleton, then render; the shop needs none
- `offline-fallback.test.tsx`: an unreachable API shows the offline banner and Retry reconnects; the offline retailer page needs no sign-in; "Use the offline demo instead" while the server wakes up

`test/db.test.ts` (8 tests) checks the database layer on whichever database is under test: `?` → `$n` conversion outside quotes, duplicate-key detection for both databases, `RETURNING` rows and change counts, counts and sums as numbers, `ON CONFLICT DO NOTHING`, rollback of failed transactions, nested transactions joining the outer one, concurrent transactions that never take more than the stock, and migrations recorded once and not re-run on restart.

`test/search.test.ts` (28 tests) covers the shared search rules: every alias, typo tolerance (5+ letters, one edit, swaps count as one), short words and two-edit typos don't match, relevance order, literal `%`/`_`, "did you mean" suggestions.

`test/web-logic.test.ts` (23 tests) covers the shared logic, the simulator maths, the browser session helpers and how public reservation updates merge with known details.

CI ([ci.yml](.github/workflows/ci.yml)) runs lint, typecheck, the API tests, the frontend tests and a production build (with the same `VITE_API_URL` and base path as GitHub Pages) on every push and pull request, and lists the bundle sizes in the run summary. A second job runs the API test suite against a **PostgreSQL 17 service container** (including the 500-concurrent-reservations race, idempotency, expiry and restart persistence) and starts the server on PostgreSQL to check `/health` and `/docs`. Any failure fails the run and blocks the Pages deploy.

TypeScript 7 (the native compiler) does the type-checking. It has no JavaScript API yet, so the `typescript` package slot holds Microsoft's TypeScript 6 API (`@typescript/typescript6`) for typescript-eslint, and `npm run typecheck` calls TypeScript 7 (`typescript-native`) directly.

## Project structure

```
src/                 Fastify API
  app.ts             routes, validation, CORS, errors, SSE
  auth.ts            password hashing, signed tokens, roles, demo accounts
  privacy.ts         what each caller may see of a reservation
  services.ts        database reads/writes and business rules
  db/                async database interface: index.ts (picks the adapter), types.ts,
                     sqlite.ts (node:sqlite + migrations), postgres.ts (pg pool + migrations)
  seed.ts            sample data (npm run db:seed)
  config.ts          environment variables (validated at start)
web/src/             React app
  data/              shared sample catalogue: stores, products, seed generator
  state/logic.ts     shared business rules (used by API and offline demo)
  state/search.ts    shared search: aliases, typo tolerance, relevance, did-you-mean
  state/DemoStore.tsx  data provider: API mode with SSE, or offline demo
  lib/api.ts         API client · lib/useRemote.ts search and analytics hooks
  lib/auth.ts        retailer sign-in session (sessionStorage) · lib/session.ts helpers
  pages/             Shop, Stores, ProductDetail, Pickups, Retailer, Simulator, How it works
  test/              frontend tests (Vitest) and the fake API they use
test/                API, auth, privacy, security, flow, config, database, search and logic tests (node:test)
  helpers/db.ts      test databases: SQLite in memory, or PostgreSQL with TEST_DATABASE_URL
scripts/             dev runner (npm run dev), build-time web env check
docs/                API reference, screenshots
render.yaml          Render Blueprint · .github/workflows: CI and Pages
```

## Known limitations

- **Sample data.** Stores, products, stock and sales history are fictional; "updated X ago" times start out simulated.
- **Shoppers have no accounts.** "My pickups" and alerts are tied to a random browser id (`X-Client-Id`), not a login. Retailer actions need a sign-in, but the demo accounts are public by design.
- **Sign-in tokens can't be revoked early.** They are stateless and expire after `TOKEN_TTL_MINUTES`; signing out removes the token from the browser. Changing `AUTH_SECRET` ends every sign-in.
- **One API instance.** With PostgreSQL the data layer could serve several instances, but live updates (Server-Sent Events) and rate limits are kept in each instance's memory, so the setup assumes one.
- **Rate limits are kept in memory**, per instance; they reset when the server restarts. Several instances would need a shared store (e.g. Redis).
- **Free hosting is slow to wake**: Render's free service sleeps after about 15 minutes idle and Neon suspends after 5; see [Free tier limitations](#free-tier-limitations).
- **The map is a schematic** of the sample store coordinates, not a street map. Directions open Google Maps.
- **The simulator** is a what-if model that runs in the browser; it doesn't use or change real stock.
- The live site only uses the API after `VITE_API_URL` is set and the API is deployed; until then it shows the offline demo.

Product photos: [Unsplash](https://unsplash.com) (Unsplash License), in `web/public/products/`.
