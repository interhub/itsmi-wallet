# Agent guide

Rules for anyone, human or tool, who changes this repository. The service moves
real money, so correctness comes before convenience.

## Money

- Amounts are `numeric(20,4)` in PostgreSQL and `Prisma.Decimal` in code. GraphQL
  returns them as strings. Never use `number`, `Float` or `Math.round` on money.
- Every change of a balance happens inside one database transaction that first
  locks the involved account rows with `SELECT ... FOR UPDATE`, always in
  ascending id order, and only then checks the available amount.
- Every mutation takes a required `idempotencyKey`. The key and the money
  movement are written in the same transaction.
- No in-process locks and no balance caches: the app runs in two replicas, only
  the database is shared.

## Database

- Applied migrations are never edited. Schema changes are new migrations in
  `prisma/migrations`, and `npx prisma migrate diff` must show no drift.
- Migrations run only in the `migrate` service of `docker-compose.yml`, once,
  before the app replicas start. The app never migrates on boot.
- The generated Prisma client (`src/generated`) is not committed. It is created
  by `npm ci` (postinstall) and during the Docker build.

## Code

- TypeScript `strict`, no `any`. Code, comments and docs are in English.
- Nested GraphQL fields are loaded through DataLoader batches created per request.
  Do not query inside a field resolver without a loader.
- Amounts and balances in tests are compared as strings or `Decimal`, never as floats.

## Checks before a commit

- `npm run build`, `npm run lint` and `npm test` pass. The end-to-end tests need
  the stack: `make up background=yes`, then `npm test`, then `make down`.
- Decisions that a reviewer may question go into `DECISIONS.md`.
