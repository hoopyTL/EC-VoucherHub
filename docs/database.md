# Database Design

The schema in [backend/prisma/schema.prisma](../backend/prisma/schema.prisma) defines **19 relational models**, **9 enums**, and **15 forward-only migrations** for PostgreSQL 16. An interactive ERD is available on [dbdiagram.io](https://dbdiagram.io/d/EC-6a2f5a635c789b8acb804888).

## Domain Tables (19 Models)

| Domain | Tables (`@@map`) | Notes |
| --- | --- | --- |
| **Identity & RBAC** | `roles`, `users`, `partners`, `branches`, `partner_staff`, `partner_staff_branches` | `User.tokenVersion` supports instant JWT revocation; `Partner` has 1:1 `ownerUserId` and unique `taxCode`; `PartnerStaffBranch` uses composite PK `(staffId, branchId)` |
| **Catalog** | `categories`, `voucher_products`, `voucher_product_branches` | Self-referencing `categories` tree with unique `(name, parentId)`; `voucher_product_branches` uses composite PK `(voucherProductId, branchId)` |
| **Cart & Checkout** | `carts`, `cart_items`, `orders`, `order_items`, `payment_transactions` | `CartItem` enforces unique `(cartId, voucherProductId)`; `OrderItem` freezes `unitPrice`; `Order.expiresAt` governs 15-minute soft reservation |
| **Voucher Fulfillment** | `issued_voucher_codes`, `usage_logs` | Unique CSPRNG `IssuedVoucherCode.code`, multi-use `remainingUses`, branch-scoped redemption history |
| **Engagement & Governance** | `reviews`, `content_items`, `audit_logs` | Unique `(customerId, voucherProductId)` review constraint; CMS banners/announcements/policies/FAQs; immutable admin audit trail |

## Database-Level Invariants (`CHECK` Constraints)

Created in the initial migration (`20260618092528_init_database`):
- `users`: at least one of `email` or `phone` is non-null.
- `voucher_products`: `sale_price < original_price`, `total_quantity >= 0`, `remaining_quantity >= 0`, `remaining_quantity <= total_quantity`, `uses_per_code IS NULL OR uses_per_code > 0`, and `is_multi_use = FALSE OR uses_per_code IS NOT NULL`.
- `cart_items` & `order_items`: `quantity > 0`.

## Composite Performance Indexes

- `branches(partner_id, is_active)` — active branch lookups for partners and redemption validation.
- `voucher_products(partner_id, created_at)`, `(partner_id, status)`, `(status, created_at)`, `(sale_start, sale_end)`, `(usage_start, usage_end)` — storefront browsing and partner inventory filtering.
- `orders(customer_id, created_at)`, `(status, created_at)`, `(status, paid_at)` — cursor-paginated order history and revenue aggregations.
- `payment_transactions(order_id, status, paid_at)` — payment history and gateway reconciliation lookups.
- `issued_voucher_codes(voucher_product_id, status)` — redemption rate and availability metrics.

## Domain State Machines

Enforced in [backend/src/domain/transitions.ts](../backend/src/domain/transitions.ts):

- **VoucherProduct (`VoucherStatus`):**
  `DRAFT -> PENDING_REVIEW -> APPROVED | REJECTED`; `REJECTED -> DRAFT`; `APPROVED -> ON_SALE | REJECTED`; `ON_SALE <-> PAUSED`; `ON_SALE | PAUSED -> DISCONTINUED` (terminal).
- **Order (`OrderStatus`):**
  `PENDING_PAYMENT -> PAID | CANCELLED`; `PAID -> REFUNDED`; `CANCELLED`, `REFUNDED` (terminal).
- **IssuedVoucherCode (`VoucherCodeStatus`):**
  `UNUSED -> USED | EXPIRED | CANCELLED | LOCKED`; `LOCKED -> UNUSED | EXPIRED | CANCELLED`; `USED`, `EXPIRED`, `CANCELLED` (terminal).
