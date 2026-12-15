# Backend Conventions

Applies to all code under `backend/src/`.

## Import Paths

- Use the `~/` alias for cross-folder imports inside `backend/src/` (e.g., `import { env } from '~/configs/env'`).
- Use relative `./` imports only within the same directory.
- Import shared contracts from `@voucher/shared`.

## Response Contract

Every HTTP endpoint (except external gateway IPN/webhook raw-format responses) returns one of two shapes:

```json
{ "success": true, "data": {} }
```

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable error message",
    "details": []
  }
}
```

Use `ApiResponse.success(res, data)` / `ApiResponse.created(res, data)` and throw `AppError` (or `HttpError`, which extends `AppError`) with codes defined in `src/utils/error-codes.ts`.

## Database & Concurrency Rules

- Access PostgreSQL exclusively through the singleton Prisma client (`~/configs/prisma`).
- If raw SQL is unavoidable (e.g., `unaccent` search), always use parameterized `Prisma.sql` tagged templates with `$queryRaw` — never string-interpolated `$queryRawUnsafe`.
- Guard multi-step financial/inventory mutations inside `prisma.$transaction` using atomic conditional `updateMany` state claims and deterministic ascending product-ID lock ordering.
- Migrations under `backend/prisma/migrations/` are strictly forward-only.
