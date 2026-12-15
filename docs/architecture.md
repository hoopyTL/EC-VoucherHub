# Architecture Overview

EC-VoucherHub is structured as an npm workspaces TypeScript monorepo (`shared`, `backend`, `frontend`) backed by PostgreSQL 16 and Prisma 6.

## Monorepo Boundaries

| Workspace | Package Name | Responsibility |
| --- | --- | --- |
| `shared/` | `@voucher/shared` | Shared enums and Zod DTO contracts imported by both API and SPA |
| `backend/` | `@voucher/backend` | Express 5 REST API, Prisma schema/migrations, transactional domain services, payment webhooks, expiry sweeper |
| `frontend/` | `@voucher/frontend` | React 18 + Vite 5 SPA covering Customer storefront, Partner Portal, Staff Redemption Desk, and Admin Console |
| `e2e/` | — | Playwright API and browser E2E test suites |
| `crawl/` | — | Standalone offline Python ETL pipeline for scraping and normalizing sample voucher datasets into CSV |

## Core Backend Engineering Flows

### 1. Inventory Reservation, Checkout & Expiry Sweeping
- **Soft-reserve at checkout (`backend/src/modules/order/order.service.ts`):** `createOrder` enforces an anti-hoarding cap (10 pending units per voucher per customer), then opens a `prisma.$transaction`:
  1. Atomically deletes selected cart items and verifies `deleted.count === cartItemIds.length` so duplicate concurrent checkouts abort with `409 Conflict`.
  2. Sorts items by `voucherProductId` ascending and executes conditional `updateMany({ where: { id, status: 'ON_SALE', remainingQuantity: { gte: qty } }, data: { remainingQuantity: { decrement: qty } } })` to prevent overselling and AB-BA lock deadlocks.
  3. Persists `Order` (`PENDING_PAYMENT`, 15-minute `expiresAt`) and `OrderItem` rows with frozen `unitPrice` snapshots.
- **Expiry sweeper (`backend/src/modules/order/order.cron.ts`):** Runs every 60s with an in-process overlap guard and graceful shutdown handle (`stop()`). Each expired order is claimed atomically via `updateMany({ where: { id, status: 'PENDING_PAYMENT', expiresAt: { lt: now } }, data: { status: 'CANCELLED' } })` before stock is restored and items are returned to the customer's cart.
- **Customer & Admin cancellation:** Both `cancelOrder` and `cancelAdminOrder` claim `PENDING_PAYMENT -> CANCELLED` conditionally first inside `$transaction`, restore `remainingQuantity` in ascending product-ID order, and mark pending `PaymentTransaction` attempts as `FAILED`.

### 2. Multi-Gateway Payment Reconciliation & Atomic Code Issuance
- Supported gateways: **VNPay** (HMAC-SHA512), **OnePay** (HMAC-SHA256), **Stripe** (raw-body webhook signature + Checkout Session API confirmation), **PayPal Sandbox** (order create + capture), and gated **Simulated** payments (`NODE_ENV === 'test'` or `ENABLE_SIMULATED_PAYMENTS=true`).
- `vnpay.ts` and `onepay.ts` verify HMAC digests with `crypto.timingSafeEqual`.
- `processPayment` claims `PENDING_PAYMENT -> PAID` via conditional `tx.order.updateMany` as the first write inside `$transaction`, ensuring concurrent IPN/webhook and redirect-verification calls cannot double-issue voucher codes.
- Voucher codes are 12-character uppercase hex tokens generated via `crypto.randomBytes(6)` (48 bits CSPRNG), deduplicated both in-batch and against PostgreSQL before bulk insertion (`createManyAndReturn`).

### 3. Branch-Scoped QR Redemption
- Customers view issued codes as inline monochrome SVGs (`qrcode`) in `/my-vouchers` and `/orders/:id`.
- Partner owners and `STAFF` accounts validate and redeem codes at `/partner/redeem` (including live rear-camera scanning via `qr-scanner`).
- `redemption.service.ts` resolves actor branch scope (`PARTNER` owns all active branches of their partner; `STAFF` is strictly limited to `PartnerStaff.status === 'ACTIVE'` + assigned `PartnerStaffBranch` rows) and performs an atomic compare-and-swap update on `(id, status: 'UNUSED', remainingUses)` before writing a `UsageLog` row.

### 4. Authentication, Live RBAC & Operations
- `authenticate` validates HS256 JWTs (`issuer`, `audience`, Zod payload schema) and verifies live account state in PostgreSQL on every request: user existence, `status !== 'LOCKED'`, `payload.ver === user.tokenVersion` (instant revocation on password change or staff updates), plus active `PARTNER` / `STAFF` approval and operating status.
- Express configures `trust proxy` from `TRUST_PROXY`, parses comma-separated `CORS_ORIGIN`, exposes `/health` (liveness) and `/health/ready` (`SELECT 1` with 2.5s timeout -> `200`/`503`), and performs graceful shutdown on `SIGINT`/`SIGTERM` (stopping the cleanup cron, draining HTTP connections, and disconnecting Prisma).
