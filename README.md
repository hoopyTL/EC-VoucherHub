# EC-VoucherHub

<p>
  <a href="https://github.com/hoopyTL/EC-VoucherHub/actions/workflows/ci.yml">
    <img src="https://github.com/hoopyTL/EC-VoucherHub/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <img src="https://img.shields.io/static/v1?label=Node.js&message=22&color=339933&style=flat&logo=nodedotjs&logoColor=white" alt="Node.js 22" />
  <img src="https://img.shields.io/static/v1?label=Express&message=5&color=000000&style=flat&logo=express&logoColor=white" alt="Express 5" />
  <img src="https://img.shields.io/static/v1?label=React&message=18&color=61DAFB&style=flat&logo=react&logoColor=111111" alt="React 18" />
  <img src="https://img.shields.io/static/v1?label=TypeScript&message=5.7&color=3178C6&style=flat&logo=typescript&logoColor=white" alt="TypeScript 5.7" />
  <img src="https://img.shields.io/static/v1?label=PostgreSQL&message=16&color=4169E1&style=flat&logo=postgresql&logoColor=white" alt="PostgreSQL 16" />
  <img src="https://img.shields.io/static/v1?label=Prisma&message=6&color=2D3748&style=flat&logo=prisma&logoColor=white" alt="Prisma 6" />
  <img src="https://img.shields.io/static/v1?label=Vite&message=5&color=646CFF&style=flat&logo=vite&logoColor=white" alt="Vite 5" />
</p>

Full-stack multi-role digital voucher e-commerce monorepo built with Express 5, React 18, TypeScript, PostgreSQL 16, Prisma 6, Zod, TanStack Query v5, and Vite 5. Designed around digital-goods marketplace edge cases: atomic inventory reservation and CSPRNG voucher code issuance, multi-gateway sandbox payment reconciliation (VNPay, OnePay, Stripe, PayPal), branch-scoped in-store QR redemption, and four-role RBAC across Customer, Partner, Staff, and Admin workspaces.

**Implemented:** Shared `@voucher/shared` contracts, Express 5 REST API with 19-table PostgreSQL schema and DB-level `CHECK` constraints, JWT authentication with live DB `tokenVersion` revocation, 7-state voucher approval FSM, atomic cart-to-order soft reservation with 15-minute expiry sweeper, VNPay/OnePay/Stripe/PayPal sandbox payment flows, CSPRNG voucher code issuance with SVG QR rendering and live camera scanning (`qr-scanner`), verified-purchase reviews, admin CMS and audit logging, bilingual `vi`/`en` i18n, offline Design Preview Mode, `/health/ready` PostgreSQL readiness probe, graceful `SIGINT`/`SIGTERM` shutdown, production backend & frontend Dockerfiles, Railway/Vercel deployment configs, and GitHub Actions CI. **Planned / In progress:** Refresh-token rotation, Redis-backed distributed rate limiting/cron locking, S3 media storage, and updated Playwright browser E2E selectors for the redesigned storefront.

## How Core Flows Work

### Concurrency, Inventory Reservation & Atomic Voucher Issuance
Checkout soft-reserves inventory for 15 minutes (`Order.expiresAt`) while enforcing a 10-unit pending anti-hoarding cap per voucher per customer. Inside `prisma.$transaction` ([order.service.ts](backend/src/modules/order/order.service.ts)), `createOrder` first deletes selected cart items and verifies `deleted.count === cartItemIds.length` so concurrent double-submits abort with `409 Conflict`, then sorts items by `voucherProductId` ascending and runs conditional `updateMany` decrements (`status: 'ON_SALE'`, `remainingQuantity >= qty`) to avoid overselling and AB-BA lock deadlocks.

Upon payment settlement, `processPayment` atomically claims `PENDING_PAYMENT -> PAID` via conditional `tx.order.updateMany` as the first write inside `$transaction`, ensuring racing webhooks and return-URL confirmations cannot issue duplicate codes. Voucher codes are 12-character uppercase hex tokens generated via `crypto.randomBytes(6)` (48 bits CSPRNG), deduplicated in-batch and against PostgreSQL before bulk insert (`createManyAndReturn`). Customer cancellation, admin cancellation, and the 60-second expiry sweeper ([order.cron.ts](backend/src/modules/order/order.cron.ts)) all claim `PENDING_PAYMENT -> CANCELLED` conditionally before restoring stock in ascending product-ID order, preventing double-restocks or overwriting paid orders.

### Multi-Gateway Payment Reconciliation
The platform integrates four sandbox gateways plus a gated simulated payment endpoint (`NODE_ENV=test` or `ENABLE_SIMULATED_PAYMENTS=true`):
- **VNPay (HMAC-SHA512)** and **OnePay (HMAC-SHA256):** Callbacks verify signatures using `crypto.timingSafeEqual` ([vnpay.ts](backend/src/utils/vnpay.ts), [onepay.ts](backend/src/utils/onepay.ts)), check exact amount parity (`totalAmount * 100`), and handle already-paid replays idempotently.
- **Stripe:** Mounts `express.raw({ type: 'application/json' })` on `POST /api/orders/webhook/stripe` before `express.json()` for signature verification, paired with `POST /api/orders/:id/stripe/confirm` to retrieve Checkout Sessions directly from Stripe on browser return.
- **PayPal Sandbox:** Creates VND-to-USD converted sandbox orders and settles them via `POST /api/orders/:id/paypal/capture` with `PayPal-Request-Id` idempotency headers.
- **Client Verification ([PaymentResultPage.tsx](frontend/src/pages/customer/PaymentResultPage.tsx)):** Never trusts query parameters to mark an order paid; triggers server-side verification/capture and polls `GET /api/orders/:id` every `1000ms` (up to 10 attempts) until the backend confirms `status === 'PAID'`.

### Branch-Scoped QR Redemption & Voucher Lifecycle FSM
Partner-authored vouchers pass through a strict 7-state finite state machine ([transitions.ts](backend/src/domain/transitions.ts)): `DRAFT -> PENDING_REVIEW -> APPROVED -> ON_SALE <-> PAUSED -> DISCONTINUED` (with `REJECTED -> DRAFT` revision loops). Customers present issued codes as inline monochrome SVG QR passes (`qrcode`) in `/my-vouchers`.

At the counter (`/partner/redeem`), partners and branch-assigned `STAFF` scan codes via rear camera (`qr-scanner`) or manual lookup. [redemption.service.ts](backend/src/modules/redemption/redemption.service.ts) enforces partner ownership, active branch status, `PartnerStaffBranch` staff assignment, and `VoucherProductBranch` allowlists, then executes an atomic compare-and-swap `updateMany` on `(id, status: 'UNUSED', remainingUses)` before recording a `UsageLog` entry—supporting both single-use and multi-use vouchers without double redemption.

### Live RBAC, Security & Operational Hygiene
Every authenticated request runs [authenticate.ts](backend/src/middlewares/authenticate.ts), validating HS256 JWTs (`issuer`, `audience`, Zod payload schema) against live PostgreSQL user state (`status !== 'LOCKED'`, `payload.ver === user.tokenVersion`, plus live `PARTNER` approval/operating status and `STAFF` active status). Password changes and staff updates bump `tokenVersion` for immediate revocation, login mitigates user enumeration with a constant-time dummy bcrypt hash, voucher uploads validate MIME + magic bytes (`JPEG`/`PNG`/`WEBP`) + 100 MB partner disk quota, and user search uses parameterized `Prisma.sql` `unaccent` queries with ORM fallback.

## System Architecture

```mermaid
flowchart TB
    Browser["React 18 SPA (Vite 5 + TanStack Query v5)\nCustomer · Partner · Staff · Admin"] --> Edge["Express 5 (TRUST_PROXY) + Helmet + CORS"]
    Gateways["VNPay · OnePay · Stripe · PayPal Sandbox"] --> Edge

    Edge --> Probes{"Probe / Static?\n/health · /health/ready · /uploads/*"}
    Probes -- "Yes" --> Health["Liveness / PostgreSQL Readiness (SELECT 1)\nor Local Static Uploads"]
    Probes -- "No" --> RouteMW["Route Rate Limiters + JWT Auth (Live DB RBAC)\n+ Role Guard + Zod Validation"]

    RouteMW --> Modules["Domain Services & Transactional Handlers\nAuth · Catalog · Cart · Orders · Payments · Redemption · Reviews · Admin"]
    Modules <--> PG[("PostgreSQL 16 (Prisma 6)\n19 Models · CHECK Constraints · Composite Indexes")]
    Modules <--> Gateways
    Cron["Order Expiry Sweeper (60s overlap-guarded)\nAtomic Claim -> Restock -> Return to Cart"] <--> PG

    Modules -- "Success" --> Out["ApiResponse Envelope ({ success: true, data })"]
    Modules -- "Error" --> ErrHandler["Global Error Handler\n(AppError / HttpError / Zod / Prisma -> { success: false, error })"]
```

## API Modules & Contract

All application routes are mounted under `/api`, with health probes at `/health` and `/health/ready`. See [docs/api.md](docs/api.md) for the full endpoint matrix.

| Domain | Route Prefix | Auth / RBAC | Scope |
| --- | --- | --- | --- |
| **Health** | `/health`, `/health/ready` | Public | Fast liveness check and PostgreSQL `SELECT 1` readiness probe (`200` / `503`) |
| **Auth & Profile** | `/api/auth/*`, `/api/me` | Public / Bearer JWT | Registration, login, generic password reset, password change (`tokenVersion++`), self profile |
| **Catalog & CMS** | `/api/categories`, `/api/content`, `/api/vouchers*` | Public | Faceted voucher search/filtering, active categories, published banners/announcements/policies/FAQs |
| **Partner & Staff Portal** | `/api/partners`, `/api/partner/*`, `/api/vouchers*` | Public (`POST /partners`) / `PARTNER` | Partner registration, branch CRUD, staff accounts & branch assignments, voucher CRUD + FSM, image uploads, reports |
| **Cart** | `/api/cart*` | `CUSTOMER` | Server-side cart CRUD with per-item cap and live `salePrice` totals |
| **Orders & Payments** | `/api/orders*`, `/api/payments/:id` | `CUSTOMER` / Verified Gateway | Soft-reserved checkout, customer cancel, VNPay/OnePay/Stripe/PayPal checkout & IPN/webhooks, payment history |
| **My Vouchers & Redemption** | `/api/my-vouchers`, `/api/voucher-codes/*` | `CUSTOMER` / `PARTNER`, `STAFF` | Personal voucher wallet (unused/used/expired), branch-scoped code validation and atomic redemption |
| **Reviews** | `/api/vouchers/:id/reviews`, `/api/reviews*` | Public / `CUSTOMER` / `ADMIN` | Verified-purchase 1–5 star reviews, eligibility lookup, star distribution aggregation |
| **Admin Operations** | `/api/admin/*` | `ADMIN` | KPI dashboard & analytics, user lock/role management, partner & voucher approvals, order cancel/refund with stock restore, CMS CRUD, audit logs |

<details>
<summary><strong>API Response & Error Contract</strong></summary>

Standard JSON responses wrap controller payloads uniformly (external gateway IPN/webhook endpoints return the gateway's required format):

```json
{
  "success": true,
  "data": {
    "status": "ok",
    "checks": {
      "postgres": {
        "status": "up",
        "latencyMs": 3
      }
    }
  }
}
```

Errors are normalized by [error-handler.ts](backend/src/middlewares/error-handler.ts) into `{ success: false, error: { code, message, details? } }`:

```json
{
  "success": false,
  "error": {
    "code": "CONFLICT",
    "message": "Order is not pending payment"
  }
}
```

</details>

## Workspaces & Frontend Routes

| Role / Workspace | Route Paths | Shell & Access Guard | Key Capabilities |
| --- | --- | --- | --- |
| **Public Storefront** | `/`, `/search`, `/vouchers/:id`, `/policy`, `/faq`, `/payment-result` | `PublicLayout` (Public) | Category/keyword/price/region filtering, voucher details, verified reviews, gateway return verification, VI/EN switcher |
| **Authentication** | `/login`, `/forgot-password`, `/register`, `/register/customer`, `/register/partner` | `PublicLayout` + `GuestRoute` + `AuthLayout` | Role-based post-login redirects, `?from` return path preservation, customer and partner onboarding forms |
| **Customer Account** | `/cart`, `/checkout`, `/orders`, `/orders/:id`, `/my-vouchers`, `/profile` | `PublicLayout` + `ProtectedRoute(['CUSTOMER'])` | Partial-cart checkout, gift recipients, 4-gateway checkout, order & payment attempt history, inline SVG QR passes |
| **Partner Portal** | `/partner`, `/partner/profile`, `/partner/branches*`, `/partner/vouchers*`, `/partner/staff*`, `/partner/reports/*` | `WorkspaceLayout('partner')` + `ProtectedRoute(['PARTNER'])` | Branch management, voucher creation & approval submissions, staff provisioning with branch scoping, sales reports |
| **Staff Redemption Desk** | `/partner/redeem` | `WorkspaceLayout('partner')` + `ProtectedRoute(['PARTNER', 'STAFF'])` | Rear-camera QR scanner (`qr-scanner`), manual lookup, branch-locked redemption confirmation |
| **Admin Console** | `/admin`, `/admin/users`, `/admin/partners`, `/admin/vouchers`, `/admin/orders`, `/admin/content`, `/admin/audit-logs` | `WorkspaceLayout('admin')` + `ProtectedRoute(['ADMIN'])` | Platform KPIs, diacritics-insensitive user search, partner/voucher approval queues, order oversight, CMS & audit log viewer |

## Design Trade-offs & Current Limitations

- **Stateless JWTs without refresh-token rotation:** Access tokens are stored in `sessionStorage` to survive external payment gateway redirects; `POST /api/auth/logout` is stateless while password changes and staff updates immediately invalidate tokens via `User.tokenVersion`. `JWT_REFRESH_SECRET` is validated in config for forward compatibility with refresh rotation.
- **Single-instance rate limiting & expiry sweeper:** Rate limiting ([rate-limit.ts](backend/src/middlewares/rate-limit.ts), bounded 10,000-key `Map`) and the 60-second order expiry sweeper ([order.cron.ts](backend/src/modules/order/order.cron.ts)) run in-process (`numReplicas = 1` in [railway.toml](railway.toml)). Scaling horizontally requires moving rate limits to Redis and guarding the sweeper with PostgreSQL `pg_try_advisory_lock`.
- **Sandbox payment integrations & linear return polling:** Stripe rejects non-test keys, PayPal targets the sandbox API, and `/payment-result` uses fixed `1000ms` polling (up to 10 attempts) rather than WebSocket push notifications.
- **Local disk media uploads:** Voucher images are stored under `backend/uploads/` and served statically; ephemeral or multi-replica production deployments should switch to S3-compatible object storage.
- **E2E & offline crawler scope:** Live HTTP E2E coverage runs in `e2e/task004-api.spec.ts` alongside the live-PostgreSQL backend Vitest integration suite, while several browser Playwright specs in `e2e/` predate the storefront redesign and are excluded from CI until their selectors are updated. `crawl/` is a standalone offline Python ETL utility for generating sample CSV datasets, not a runtime backend service.

## Deployment & Live Demo

| Service | Endpoint | Notes |
| --- | --- | --- |
| **Frontend Storefront (Vercel)** | [https://ec-voucherhub.vercel.app](https://ec-voucherhub.vercel.app) | Connected via `VITE_API_BASE_URL`; origin whitelisted in `CORS_ORIGIN` |
| **API Health (Liveness)** | [https://ec-voucherhub-api.onrender.com/health](https://ec-voucherhub-api.onrender.com/health) | Render backend service (`GET /health/ready` checks PostgreSQL `SELECT 1`) |
| **API Base URL (Render)** | `https://ec-voucherhub-api.onrender.com/api` | REST prefix for API clients (copy-paste for Postman / `VITE_API_BASE_URL`) |
| **Database ERD (dbdiagram.io)** | [https://dbdiagram.io/d/EC-6a2f5a635c789b8acb804888](https://dbdiagram.io/d/EC-6a2f5a635c789b8acb804888) | Interactive relational schema diagram |

> **Hosted environment note:** The live deployment runs on **Vercel** (frontend), **Render** (Express API, Singapore region), and **Supabase** (managed PostgreSQL). Because Supabase Free Tier pauses after extended inactivity and Render Free Tier sleeps when idle, if live data requests return unavailable, you can launch the zero-backend UI preview (`npm run dev:design --workspace=frontend`) or run the full stack locally via Docker Compose.

Production packaging is supported via [backend/Dockerfile](backend/Dockerfile) (`node:22-alpine`, non-root `USER node`), [frontend/Dockerfile](frontend/Dockerfile) (multi-stage `node:22-alpine` -> `nginxinc/nginx-unprivileged:1.27-alpine` on port `8080` with `/api` and `/uploads` proxy rules in [frontend/nginx.conf](frontend/nginx.conf)), [vercel.json](vercel.json) SPA rewrites, and [railway.toml](railway.toml) (`preDeployCommand = "npm run db:deploy"`, healthcheck `/health/ready`). Every push and pull request targeting `main` is verified by [.github/workflows/ci.yml](.github/workflows/ci.yml) (Node 22, Prettier check, zero-warning ESLint, workspace/test/E2E TypeScript checks, monorepo build, Prisma migrations against PostgreSQL 16, backend unit/integration suite, frontend Vitest suite, and both backend & frontend `docker build` checks).

## Quick Start

Requires **Node.js >= 20** (Node 22 LTS recommended), **npm >= 9**, and **Docker / Docker Compose**.

```bash
npm ci
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
docker compose up -d
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

Local endpoints once running:
- Frontend SPA: `http://localhost:5173`
- Backend REST API: `http://localhost:4000/api`
- Health / Readiness probes: `http://localhost:4000/health`, `http://localhost:4000/health/ready`

To preview the UI across all roles with zero backend or database setup (see [docs/design-preview.md](docs/design-preview.md)):

```bash
npm run dev:design --workspace=frontend
```

Pre-seeded local accounts from `npm run db:seed` (all share password `12345678`):
- **Admin:** `admin@voucherhub.com`
- **Customers:** `customer@voucherhub.com`, `linh.customer@voucherhub.com`
- **Approved Partners:** `owner@highlands.example`, `owner@lotus-spa.example`
- **Pending Partner:** `pending.partner@voucherhub.com`
- **Branch Staff:** `staff@highlands.example` (assigned to Highlands branches)

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Monorepo & Language** | npm workspaces (`@voucher/shared`, `@voucher/backend`, `@voucher/frontend`), TypeScript 5.7 |
| **Backend API** | Node.js 22, Express 5, Helmet, CORS, Morgan, Multer, Zod 4 |
| **Database & ORM** | PostgreSQL 16 (`docker-compose.yml`), Prisma 6 (19 models, 15 migrations, composite indexes, `CHECK` constraints) |
| **Frontend SPA** | React 18, Vite 5, React Router v6, TanStack Query v5, Axios, `i18next` / `react-i18next`, `lucide-react` |
| **Payments & QR** | VNPay (HMAC-SHA512), OnePay (HMAC-SHA256), Stripe SDK v22, PayPal Sandbox REST API, `qrcode`, `qr-scanner` |
| **Offline Data Utility** | Python (`requests`, `BeautifulSoup4`, `bcrypt`) under `crawl/` |
| **Testing & Delivery** | Vitest, Supertest, Testing Library, `fast-check` property tests, Playwright, ESLint 9, Prettier, Husky, Docker, GitHub Actions |

## Project Structure

```text
EC-VoucherHub/
├── shared/             # @voucher/shared — shared enums & Zod DTO contracts
├── backend/            # @voucher/backend — Express 5 API, Prisma schema/migrations, domain modules, Dockerfile
├── frontend/           # @voucher/frontend — React 18 SPA, 4 role workspaces, design preview, Dockerfile/nginx
├── e2e/                # Playwright API & browser E2E test suites
├── crawl/              # Standalone offline Python ETL pipeline for sample voucher CSV generation
├── docs/               # Architecture, database design, REST API reference, and design-preview guides
├── scripts/            # Cross-platform monorepo dev runner (scripts/dev.mjs)
├── docker-compose.yml  # Local PostgreSQL 16 service
├── railway.toml        # Railway backend deployment manifest
└── vercel.json         # Vercel SPA rewrite config
```

Additional documentation in this repository:
- [docs/architecture.md](docs/architecture.md) — Monorepo boundaries and transactional core flow specs
- [docs/database.md](docs/database.md) — 19-table schema, `CHECK` constraints, composite indexes, and domain FSMs
- [docs/api.md](docs/api.md) — REST API endpoint reference and error contract
- [docs/design-preview.md](docs/design-preview.md) — Offline UI preview mode without backend/DB
- [CONTRIBUTING.md](CONTRIBUTING.md) — Local workflow and PR quality gates

## Testing & Verification

Backend integration tests run against an isolated local PostgreSQL database (`voucherhub_test`), enforced by `assertTestDatabaseUrl` in [setup.ts](backend/src/test/setup.ts) so dev/production databases are never touched.

```bash
npm run format:check
npm run lint:check
npm run typecheck
npm run typecheck:test --workspace=backend
npm run typecheck:e2e
npm run build
npm run test --workspace=backend
npm run test --workspace=frontend
```

<details>
<summary><strong>Environment Variables (.env.example)</strong></summary>

Backend environment variables are validated fail-closed at startup via Zod ([env.ts](backend/src/configs/env.ts)):

| Variable | Workspace | Required | Notes & Default |
| --- | --- | --- | --- |
| `DATABASE_URL` | `backend` | Yes | PostgreSQL connection string (`postgresql://postgres:postgres@localhost:5432/voucherhub`) |
| `JWT_SECRET`, `JWT_REFRESH_SECRET` | `backend` | Yes | Must be `>= 32` chars and non-placeholder in `production`; TTLs default to `7d` / `30d` |
| `PORT`, `NODE_ENV` | `backend` | No | `4000`, `development` |
| `CORS_ORIGIN`, `TRUST_PROXY` | `backend` | No | Comma-separated origins (default `http://localhost:5173`); `TRUST_PROXY` hop count (default `1`) |
| `ENABLE_SIMULATED_PAYMENTS` | `backend` | No | `false` (`POST /api/orders/:id/payment` enabled only in `test` or when explicitly `true`) |
| `VNP_*`, `ONEPAY_*`, `STRIPE_*`, `PAYPAL_*` | `backend` | No | Sandbox gateway credentials and return URLs |
| `VITE_API_BASE_URL` | `frontend` | No | Default `/api` (proxied to `http://127.0.0.1:4000` in Vite dev server) |

</details>

<details>
<summary><strong>Available npm Scripts (package.json)</strong></summary>

| Script | Purpose |
| --- | --- |
| `npm run dev` | Start backend (`:4000`) and frontend (`:5173`) concurrently |
| `npm run dev:design --workspace=frontend` | Start frontend in offline Design Preview Mode with mocked data |
| `npm run build` | Compile `shared` -> `backend` -> `frontend` production bundles |
| `npm run format` / `npm run format:check` | Format with Prettier or verify formatting |
| `npm run lint` / `npm run lint:check` / `npm run lint:fix` | Run ESLint, strict zero-warning check, or auto-fix |
| `npm run typecheck` / `npm run typecheck:e2e` | Type-check all workspaces and the Playwright E2E suite |
| `npm test` | Run backend and frontend Vitest suites |
| `npm run test:e2e` | Run Playwright E2E suite against local `voucherhub_test` DB |
| `npm run db:generate` / `db:migrate` / `db:deploy` / `db:status` | Prisma client generation, dev/prod migrations, and migration status |
| `npm run db:seed` / `npm run db:seed:full` | Seed baseline demo accounts/vouchers or extended marketplace catalog |

</details>

## License

Distributed under the [MIT License](LICENSE).
