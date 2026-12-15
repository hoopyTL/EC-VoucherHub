# REST API Reference

Base URL (local dev): `http://localhost:4000` (application endpoints under `/api`, probes at `/health` and `/health/ready`).

## Response Envelope

Success responses (`200`, `201`):

```json
{
  "success": true,
  "data": {}
}
```

Error responses (`4xx`, `5xx`):

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable message",
    "details": [{ "field": "email", "message": "Invalid email" }]
  }
}
```

## Endpoint Groups

| Domain | Endpoints | Auth / Role |
| --- | --- | --- |
| **Health** | `GET /health`, `GET /health/ready` | Public |
| **Auth & Profile** | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/password-reset`, `POST /api/auth/logout`, `PATCH /api/auth/password`, `GET/PATCH /api/me` | Public (auth mutations) / Authenticated |
| **Catalog & Content** | `GET /api/categories`, `GET /api/content`, `GET /api/vouchers`, `GET /api/vouchers/filters`, `GET /api/vouchers/:id`, `GET /api/vouchers/:id/reviews` | Public |
| **Partner Onboarding & Portal** | `POST /api/partners` (public), `GET/PATCH /api/partner`, `GET/POST/PATCH/DELETE /api/partner/branches*`, `GET/POST/PATCH /api/partner/staff*`, `POST /api/vouchers/images`, `POST/PATCH /api/vouchers*`, `POST /api/vouchers/:id/submission`, `POST /api/vouchers/:id/draft`, `PATCH /api/vouchers/:id/status`, `GET /api/partner/vouchers*`, `GET /api/partner/reports` | Public (`POST /partners`) / `PARTNER` |
| **Cart** | `GET /api/cart`, `POST /api/cart/items`, `PATCH/DELETE /api/cart/items/:itemId` | `CUSTOMER` |
| **Orders & Payments** | `POST/GET /api/orders`, `GET /api/orders/:id`, `POST /api/orders/:id/cancel`, `GET /api/orders/:id/{vnpay,onepay,stripe,paypal}`, `POST /api/orders/:id/paypal/capture`, `POST /api/orders/:id/payment` (test/opt-in), `GET /api/orders/:orderId/payments`, `GET /api/payments/:id` | `CUSTOMER` |
| **Payment Webhooks & Callbacks** | `GET /api/orders/vnpay-ipn`, `GET /api/orders/onepay-ipn`, `POST /api/orders/webhook/stripe`, `POST /api/orders/:id/stripe/confirm` | Public (HMAC / Stripe signature or API verified) |
| **My Vouchers & Redemption** | `GET /api/my-vouchers` (`CUSTOMER`); `GET /api/voucher-code-branches`, `GET /api/voucher-codes/:code`, `POST /api/voucher-codes/:code/redemption` (`PARTNER`, `STAFF`) | `CUSTOMER` / `PARTNER`, `STAFF` |
| **Reviews** | `POST /api/reviews`, `GET /api/reviews/me`, `GET /api/reviews/eligible`, `PATCH /api/reviews/:id`, `DELETE /api/reviews/:id` | `CUSTOMER` (owner or `ADMIN` for `DELETE`) |
| **Admin Operations** | `GET /api/admin/dashboard`, `GET /api/admin/dashboard/stats`, `GET /api/admin/analytics`, `GET /api/admin/users`, `PATCH /api/admin/users/:id/{lock,unlock,role,status}`, `POST/GET/PATCH/DELETE /api/admin/partners*`, `GET/PATCH /api/admin/vouchers*`, `GET /api/admin/orders*`, `PATCH /api/admin/orders/:id/{cancel,refund}`, `GET /api/admin/codes`, `GET /api/admin/usage-logs`, `GET/POST/PATCH/DELETE /api/admin/content*`, `GET /api/admin/audit-logs` | `ADMIN` |
