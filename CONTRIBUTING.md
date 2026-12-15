# Contributing to EC-VoucherHub

## Prerequisites

- **Node.js >= 20** (Node 22 LTS used in CI and Dockerfiles)
- **npm >= 9**
- **Docker / Docker Compose** (PostgreSQL 16)

## Local Setup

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

## Workspace Architecture

- `shared/` (`@voucher/shared`) — shared enums and Zod DTO contracts; must never import from `backend/` or `frontend/`.
- `backend/` (`@voucher/backend`) — Express 5 + Prisma 6 REST API (`~/*` path alias inside `backend/src/`).
- `frontend/` (`@voucher/frontend`) — React 18 + Vite 5 + TanStack Query v5 SPA.
- `e2e/` — Playwright API & browser test suites.

## Quality Gate (Before Opening a PR)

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

## Commit & Branch Conventions

- Follow [Conventional Commits](https://www.conventionalcommits.org/): `feat(<scope>): ...`, `fix(<scope>): ...`, `refactor(<scope>): ...`, `test(<scope>): ...`, `docs(<scope>): ...`, `ci(<scope>): ...`, `chore(<scope>): ...`.
- Keep PRs focused, update relevant files under `docs/` when routes or schema change, and ensure CI passes before merging to `main`.
