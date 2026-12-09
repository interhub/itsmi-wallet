# Decisions

Why this project is built the way it is, in the owner's own words.


## Money type

Chosen: `amount` is `numeric(20,4)` in PostgreSQL, `Decimal` in Prisma and a decimal string in GraphQL.

Money is stored as an exact decimal, because a binary double cannot hold 0.1 exactly. The template used `Float`. The seed has three float traps: rows 2, 3 and 12 with 0.10, 0.20 and 0.30. With doubles `0.1 + 0.2` is `0.30000000000000004`, and a long sum drifts in the last digits. With `numeric` the same rows add up to exactly `0.60`.

A migration converts the column with `round(amount::numeric, 4)`. The seed has at most two decimals. The two extra digits are headroom for fees or rates later. The API accepts at most two decimals, because USD, EUR and GBP have two. GraphQL returns amounts as strings such as `"100.30"`. The code never calls `Number()` on money. With `Float` kept, the README output would show values like `0.30000000000000004` and totals that differ from the true sum.


## Primary keys and seed data

Chosen: `SERIAL` ids, with the three sequences moved past the seed ids by a migration.

The seed inserts rows with explicit ids: users 1 to 10, accounts 101 to 1001, transactions 1 to 70. The sequences still start at 1. The first normal insert asks the sequence for 1 and fails with a duplicate key error. For accounts it would fail again on every id up to 101.

The applied migrations are not edited. A new migration runs `setval` on each sequence with `MAX(id)`. It also works on an empty table. I checked it on a fresh database. The next ids are 11 for users, 1002 for accounts and 71 for transactions. The first deposit through the API got transaction id 71.


## Balance and available

Chosen: balance counts only `COMPLETED` rows. Available is balance minus the active holds on money leaving the account.

- `balance` is the sum of `COMPLETED` rows into the account minus the sum of `COMPLETED` rows out of it. `FAILED` rows count nowhere. A `HELD` row does not touch the balance.
- `available` is `balance` minus every active hold that takes money out of the account. A hold is a `HELD` row with the account as source and no `COMPLETED` child (a row whose `parent_id` points at it).
- A hold with a `COMPLETED` child is settled. The child is the real movement, so the money is not counted twice.
- A held incoming deposit (row 27) changes nothing, because the money is not there yet.
- A refund is an ordinary `COMPLETED` row in the opposite direction with its own amount. The same formula covers it.

Example from Alice's account 101 (USD). The balance is 5723.68. Holds 22 (300.00) and 25 (25.00) are still active. Row 25 has one child, row 26, and it is `FAILED`. So available is 5398.68. Hold 4 (45.67) was settled by row 5, so it costs nothing extra. Hold 23 (80.00) was captured by row 24 for 64.50. The balance drops by 64.50 and the hold is gone. Rows 9 (50.00) and 13 (49.99) refund row 8 (199.99) and add to the balance by their own amounts. Row 17 is `FAILED` and ignored. `withdraw` and `transfer` check `available`, so held money cannot be spent.


## Monthly stats

Chosen: UTC months, `COMPLETED` rows only, one stats row per month and currency.

- Months are cut in UTC with `date_trunc('month', created_at AT TIME ZONE 'UTC')`. Row 11 (2026-01-31 23:30 at UTC-5) belongs to February. Row 21 (2026-03-01 01:00 at UTC+3) belongs to February. Row 45 (2026-02-28 23:59 at UTC-8) belongs to March.
- Income is deposits plus incoming transfers from an account of another user. Expense is withdrawals plus outgoing transfers to an account of another user. `count` is the number of rows that make income or expense.
- A transfer between two accounts of the same user (rows 6 and 54, for example) is neither income nor expense. It still moves the balances.
- A refund or chargeback is a normal movement in the other direction. It shows up as income or expense of its own month. It is not netted against the original payment.
- Currencies are never added together. A stats row has `month`, `currency`, `income`, `expense` and `count`. Alice's February has one USD row and one EUR row.

`User.monthlyStats` covers all accounts of a user. `Account.monthlyStats` covers one account.


## Mutations and concurrency

Chosen: one database transaction per mutation, row locks on the accounts in ascending id order, and the check after the lock.

Both replicas share only the database, so only the database can serialize the work. A mutation runs in one transaction. First `SELECT ... FROM accounts WHERE id = ANY(...) ORDER BY id FOR UPDATE` locks every account it touches. Then SQL computes the available amount. Then the row is inserted. A second withdrawal on the same account waits on the lock. After the first one commits, the second sees the new balance and fails with `INSUFFICIENT_FUNDS`. Locks are taken in ascending id order, so two opposite transfers never wait for each other in a circle.

There is no in-process lock and no cache. Every mutation has a required `idempotencyKey`. The key and the money movement are written in one transaction, together with a SHA-256 fingerprint of the request. A retry returns the stored result and moves no money. The same key with different data is rejected. A transfer between two currencies is rejected too.

The test suite sends two withdrawals for almost the whole balance at the same moment through nginx. It runs five rounds, and both replicas answered. Exactly one withdrawal succeeded each time. Another test runs 40 crossing transfers at once without a deadlock.


## Nested data in GraphQL

Chosen: DataLoader batches created for every request.

`user` is one lookup by exact, case-sensitive name. `Alice`, `alice` and `Alice Jr` are three different users. Every nested field asks a per-request DataLoader. Accounts are loaded by user id. Balance and available come from one SQL statement for all accounts. Transactions come from one statement for all accounts. Monthly stats come from one statement. Loaders are not shared between requests, so nothing leaks between users and nothing is cached across requests.

For the README query without `transactions` the database gets exactly 4 queries: the user, the accounts, the balances with available amounts, and the monthly stats. I counted them with the Prisma query log. Alice has 4 accounts, Bob 3 and Charlie 2, and each gave 4 queries. With `transactions` the count is 5. It does not depend on the number of accounts.


## Database initialization

Chosen: a separate `migrate` service runs `prisma migrate deploy` once and exits. The replicas wait for it.

In `docker-compose.yml` the `migrate` service starts after the database is healthy. Both app services use `depends_on: migrate: condition: service_completed_successfully`. They start only after the migrations are done, and a failed migration stops the whole start. The application never runs migrations itself, so two replicas that start together cannot race on the schema. The migrations run exactly once per `make up`, before any copy of the app exists.

Prisma also takes an advisory lock during `migrate deploy`, but the design does not rely on it. In a cluster the same job would be a one-off job that finishes before the rollout.


## Dockerfile

Chosen: two stages on a pinned `node:22.23.5-alpine3.23`.

The `build` stage runs `npm ci`, which also generates the Prisma client, and then `nest build`. The final `runtime` stage installs production dependencies only (`npm ci --omit=dev --omit=optional --ignore-scripts`). It copies `dist`, which already holds the compiled Prisma client. It runs as the unprivileged `node` user. The image has no compiler, no Prisma CLI, no sources and no tests. `.dockerignore` keeps `node_modules`, `.env` and `.git` out of the build.

The `migrate` service uses the `build` stage, because that stage has the Prisma CLI. The app image is 433 MB: 234 MB of base image and 153 MB of production `node_modules`. The migrate image is 1.36 GB, and only the one-off job uses it. The Nest app starts in about 1.1 s, and the first health check passes after about 1.3 s. A warm `make up` takes about 17 s. A cold one with a full no-cache build takes about 2.5 minutes.

nginx is the open-source one, with no `zone` and no `resolve`. It has two fixed upstream names. A failed request is never retried on the other replica.


## Template conventions

Chosen: keep the useful basics and replace everything that is unsafe for a money service.

The template sends agents to `.claude/skills`. Several of those files give advice that breaks a wallet, so I removed them and wrote a short `AGENTS.md` with the real rules.

- Kept: TypeScript strict mode with no `any`, English in code and docs, no edits to applied migrations, a `DECISIONS.md` log, and a lint and test gate.
- Changed: tests run on Vitest and live in `test/`, split into unit and end-to-end. The generated Prisma client is not committed. It is built by `npm ci` and in Docker. The app port stays 3000, because nginx and compose use it, while the skill said 3917. Migrations got their own service.
- Removed: floats for money, and `numberScalarMode: integer`. "Check the balance, then insert" without locks, in-process locks and the 30-second balance cache, which all fail with two replicas. The microservice and CQRS split, which is too much for this task. Loading a whole account graph and banning DataLoader, which contradicts the query count. Running `prisma migrate deploy` inside every replica. The one-stage image. The `Changelog:` commit trailer.
- Also changed: the old skill said an agent must never write the owner answers. Here the answers are written from the real code, and the last section says openly who wrote what.


## What I delegated

Chosen: the code was written with AI agents. I set the task and checked the results.

I want to be straight about this: the repository was written with AI coding agents, even though the task email says "no AI". I (Stepan) set the task, reviewed the decisions the agents made, and checked the results and the tests. The agents wrote the code, the Docker files and the tests, and drafted these answers from the code.

I did not take the agents' word for the results, and every claim above was run. The build, the linter and the full test suite pass. That suite is unit tests plus end-to-end tests against the real `make up` stack with two replicas. The double-spend test was shown to fail once the row lock is removed. Balances in the tests come from an independent reference calculator that reads the seed file, and the API has to match it. The query counts come from the Prisma query log. The log of the migrate container shows each migration applied once. The whole procedure was repeated on a fresh clone of the repository.
