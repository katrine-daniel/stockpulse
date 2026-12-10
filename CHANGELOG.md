# Changelog

All notable changes to StockPulse. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] – 2026-12-10

First stable release: a production-ready full-stack app that can be hosted for free.

### Added
- **PostgreSQL support** for free hosting (Neon or Supabase): a small async database interface in `src/db/` with a SQLite adapter (local development and tests, still the default) and a PostgreSQL adapter (`pg` pool, SSL from the URL). `DATABASE_URL` selects PostgreSQL.
- PostgreSQL migrations equivalent to the SQLite schema, tracked in `schema_migrations` and applied under an advisory lock.
- `/health` reports `databaseType` (`sqlite` or `postgres`) and the app version, never the connection URL.
- **OpenAPI docs** at `/docs` (Swagger UI) and `/docs/json`, generated from the route schemas, with tags, summaries and the Bearer scheme on signed-in routes.
- CI job that runs the whole API test suite against a PostgreSQL 17 service container (500 concurrent reservations, idempotency, expiry, restart persistence) and starts the server on PostgreSQL.
- Database adapter tests (`test/db.test.ts`) and a `DATABASE_URL` configuration test.
- README: Highlights, a click-by-click **Deployment (free)** guide and an honest free-tier limitations table.

### Changed
- Services, sign-in and routes are async. Reservation lines lock inventory rows in product order (no deadlocks on PostgreSQL); a duplicate `Idempotency-Key` sent at the same moment is answered as a replay; status changes are guarded on the status just read.
- Seeding uses multi-row inserts (a few round trips to a remote database instead of hundreds).
- `render.yaml` targets Render's **free** plan: no disk, `DATABASE_URL` entered in Render (`sync: false`), generated `AUTH_SECRET`.
- `DATABASE_URL` is validated at start-up; errors never repeat it.

### Unchanged on purpose
- SQLite migrations and their `user_version` tracking, so existing local databases open and keep their data.
- The frontend, its offline demo fallback, and local development with no account, service or key.

## Development milestones before 1.0.0

These were developed on `main` without version tags.

### 2026-12-09 – Smarter search
Hindi/English aliases (doodh → milk …), one-letter typo tolerance for words of 5+ letters and "did you mean …?" from one shared module used by the API and the offline demo; helpful empty states.

### 2026-12-08 – CI/CD and performance
ESLint (flat config, typescript-eslint, React hooks), CI-gated Pages deploys, lazy-loaded pages (main bundle −18 %), build-time `VITE_API_URL` checks and fail-fast server configuration.

### 2026-12-07 – Frontend and integration tests
Vitest + Testing Library + jsdom tests for search, reservations, retailer sign-in and the offline fallback; end-to-end API flow tests.

### 2026-12-06 – API security
Per-IP rate limits with `429 rate_limited` and `Retry-After`, security headers, request ids, and 500 responses that never leak stack traces or SQL.

### 2026-12-05 – Privacy and data cleanup
Public reservation views hide customer details, stricter input validation, and a cleanup job for old idempotency keys, movements and closed reservations.

### 2026-12-04 – Retailer sign-in
scrypt-hashed accounts, HMAC-signed expiring tokens and role-based access (admin for all stores, retailer for one store); demo accounts labelled demo only.

### 2026-12-03 – Full-stack app
Fastify + SQLite REST API connected to the React app: inventory, reservations that never oversell, idempotency keys, expiring holds, back-in-stock alerts, analytics and live updates over Server-Sent Events.

### 2026-11-30 to 2026-12-02 – Prototype and design
Inventory API prototype, shopper app, retailer dashboard, stockout simulator, the navy and teal design system and the GitHub Pages deploy.

[1.0.0]: https://github.com/katrine-daniel/stockpulse/releases/tag/v1.0.0
