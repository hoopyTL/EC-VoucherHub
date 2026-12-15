# Frontend Design Preview Mode

`frontend/` supports a deterministic offline **Design Preview Mode** (`VITE_DESIGN_PREVIEW=true`) that swaps the Axios transport to an in-memory mock adapter ([frontend/src/design-preview/apiAdapter.ts](../frontend/src/design-preview/apiAdapter.ts)), allowing full UI exploration across all four roles without starting PostgreSQL or the Express server.

## Run Locally

```bash
npm run dev:design --workspace=frontend
```

## Automatic Role Routing

In preview mode, `AuthContext` resolves an active demo session from the URL prefix:

| URL Prefix | Active Demo Role | Example Routes |
| --- | --- | --- |
| `/`, `/search`, `/cart`, `/orders`, `/my-vouchers` | `CUSTOMER` | `/`, `/search`, `/cart`, `/my-vouchers` |
| `/partner/*` | `PARTNER` | `/partner`, `/partner/vouchers`, `/partner/branches`, `/partner/redeem` |
| `/admin/*` | `ADMIN` | `/admin`, `/admin/partners`, `/admin/vouchers`, `/admin/orders`, `/admin/audit-logs` |
| `/login`, `/register/*`, `/forgot-password` | Unauthenticated guest | `/login`, `/register` |
