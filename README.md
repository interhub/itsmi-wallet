# Wallet
Backend for a wallet: NestJS + Prisma + GraphQL + PostgreSQL, two application replicas behind nginx. Money is stored as exact decimals, balances are never checked without a row lock, and every mutation is idempotent. Design answers are in [DECISIONS.md](DECISIONS.md). <img src="docs/images/cover.webp" alt="Hand-drawn wallet with coins" width="100%">

## About the candidate
<table><tr><td width="180" valign="top"><img src="docs/images/stepan.jpg" alt="Stepan Turchenko" width="160"></td><td valign="top">

**Stepan Turchenko**<br>
Candidate for Backend developer (NestJS, PostgreSQL, Kubernetes) at IT Solutions Management International, project Charitable Foundation Milicenta.

- Six years of commercial development.
- Main stack: TypeScript, Node.js, NestJS and SQL.
- Payments through several providers, including Stripe and Adapty.
- English C1, used daily at work.
- [GitHub](https://github.com/interhub) · [LinkedIn](https://www.linkedin.com/in/stepanturchenko) · [Website](https://personal-info.ru)

</td></tr></table>

## Run
Requires Docker with Compose v2. The first start builds the images, so it needs network access. <img src="docs/images/stack-status.webp" alt="Terminal output of docker compose ps" width="100%">

```bash
make up                  # foreground, Ctrl+C stops it
make up background=yes   # detached, returns when everything is healthy
make down                # removes containers, volumes and built images
```

Each step waits for the one before it. What `make up` starts, in this order:
1. `db` - PostgreSQL 19.
2. `migrate` - runs `prisma migrate deploy` once and exits.
3. `app-1`, `app-2` - two copies of the API, started only after `migrate` finished successfully.
4. `nginx` - round-robin in front of both, published on http://localhost:3000.

Endpoints: `POST /graphql` (Apollo landing page on `GET /graphql`), `GET /health`. Every response carries `X-Served-By: app-1` or `app-2`. <img src="docs/images/replicas.webp" alt="Hand-drawn two replicas behind one gate" width="100%">

## Tests
```bash
make up background=yes
npm ci
npm test            # unit tests + end-to-end tests against the running stack
npm run test:unit   # unit tests only, no stack needed
make down
```

The end-to-end tests include a double-spend check. Two withdrawals, each for almost the whole balance, are sent at the same moment through nginx, so they reach both replicas. Exactly one succeeds and the balance stays non-negative. The tests create their own users and accounts in the database and delete them afterwards, so the seed data and the answers below stay untouched. `BASE_URL` points the tests at another address.

## The query from the task
```graphql
query { user(name: "Alice") { name accounts { currency balance available transactions { amount createdAt } } monthlyStats { month income expense count } } }
```

Answers from a fresh `make up` (the seed data is the only data): Amounts are strings, so a client can never see `0.30000000000000004`. `transactions` lists every row that touches the account, whatever its status. `monthlyStats` has one row per month and currency. Months are cut in UTC. Only `COMPLETED` rows count. A transfer between two accounts of the same user is not income or expense. Currencies are never added together. <img src="docs/images/sandbox-query.webp" alt="Apollo Sandbox query and response" width="100%">

### Alice
```json
{"data":{"user":{"name":"Alice",
  "accounts":[
    {"currency":"USD","balance":"5723.68","available":"5398.68","transactions":[{"amount":"2500.10","createdAt":"2025-12-15T09:00:00.000Z"},{"amount":"0.10","createdAt":"2026-01-02T10:00:00.000Z"},{"amount":"0.20","createdAt":"2026-01-02T10:05:00.000Z"},{"amount":"45.67","createdAt":"2026-01-05T18:00:00.000Z"},{"amount":"45.67","createdAt":"2026-01-06T03:00:00.000Z"},{"amount":"1000.00","createdAt":"2026-01-10T12:00:00.000Z"},{"amount":"2500.10","createdAt":"2026-01-15T09:00:00.000Z"},{"amount":"199.99","createdAt":"2026-01-20T14:00:00.000Z"},{"amount":"50.00","createdAt":"2026-01-25T11:00:00.000Z"},{"amount":"20.00","createdAt":"2026-01-31T23:59:59.999Z"},{"amount":"0.30","createdAt":"2026-02-01T00:00:00.000Z"},{"amount":"12.34","createdAt":"2026-02-01T04:30:00.000Z"},{"amount":"49.99","createdAt":"2026-02-03T11:00:00.000Z"},{"amount":"33.33","createdAt":"2026-02-10T10:00:00.000Z"},{"amount":"33.33","createdAt":"2026-02-11T10:00:00.000Z"},{"amount":"33.33","createdAt":"2026-02-12T10:00:00.000Z"},{"amount":"150.00","createdAt":"2026-02-14T10:00:00.000Z"},{"amount":"75.25","createdAt":"2026-02-15T10:00:00.000Z"},{"amount":"1100.00","createdAt":"2026-02-20T12:00:00.000Z"},{"amount":"100.00","createdAt":"2026-02-28T22:00:00.000Z"},{"amount":"300.00","createdAt":"2026-03-05T10:00:00.000Z"},{"amount":"80.00","createdAt":"2026-03-06T10:00:00.000Z"},{"amount":"64.50","createdAt":"2026-03-07T10:00:00.000Z"},{"amount":"25.00","createdAt":"2026-03-08T10:00:00.000Z"},{"amount":"25.00","createdAt":"2026-03-09T10:00:00.000Z"},{"amount":"1000.00","createdAt":"2026-03-10T10:00:00.000Z"},{"amount":"2500.10","createdAt":"2026-03-12T09:00:00.000Z"},{"amount":"500.00","createdAt":"2026-03-20T12:00:00.000Z"},{"amount":"200.00","createdAt":"2026-04-01T12:00:00.000Z"},{"amount":"9.97","createdAt":"2026-12-01T08:00:00.000Z"}]},
    {"currency":"USD","balance":"501.23","available":"301.23","transactions":[{"amount":"1000.00","createdAt":"2026-01-10T12:00:00.000Z"},{"amount":"1.23","createdAt":"2026-02-01T00:00:01.000Z"},{"amount":"500.00","createdAt":"2026-03-20T12:00:00.000Z"},{"amount":"200.00","createdAt":"2026-04-01T12:00:00.000Z"}]},
    {"currency":"EUR","balance":"972.62","available":"972.62","transactions":[{"amount":"1012.00","createdAt":"2026-02-20T12:00:00.000Z"},{"amount":"19.99","createdAt":"2026-02-22T10:00:00.000Z"},{"amount":"19.99","createdAt":"2026-02-23T10:00:00.000Z"},{"amount":"19.99","createdAt":"2026-02-24T10:00:00.000Z"},{"amount":"19.99","createdAt":"2026-03-03T10:00:00.000Z"},{"amount":"0.70","createdAt":"2026-03-25T10:00:00.000Z"},{"amount":"0.10","createdAt":"2026-03-26T10:00:00.000Z"},{"amount":"500.00","createdAt":"2026-04-02T10:00:00.000Z"}]},
    {"currency":"GBP","balance":"0.00","available":"0.00","transactions":[]}
  ],
  "monthlyStats":[{"month":"2025-12","income":"2500.10","expense":"0.00","count":1},{"month":"2026-01","income":"2550.40","expense":"265.66","count":7},{"month":"2026-02","income":"1012.00","expense":"59.97","count":4},{"month":"2026-02","income":"226.77","expense":"1212.33","count":10},{"month":"2026-03","income":"20.69","expense":"0.10","count":3},{"month":"2026-03","income":"2500.10","expense":"64.50","count":2},{"month":"2026-12","income":"0.00","expense":"9.97","count":1}]}}}
```

### Bob
```json
{"data":{"user":{"name":"Bob",
  "accounts":[
    {"currency":"USD","balance":"620.57","available":"560.57","transactions":[{"amount":"1800.00","createdAt":"2026-01-15T09:00:00.000Z"},{"amount":"250.00","createdAt":"2026-01-20T10:00:00.000Z"},{"amount":"125.00","createdAt":"2026-02-02T10:00:00.000Z"},{"amount":"150.00","createdAt":"2026-02-14T10:00:00.000Z"},{"amount":"75.25","createdAt":"2026-02-15T10:00:00.000Z"},{"amount":"500.00","createdAt":"2026-02-18T12:00:00.000Z"},{"amount":"88.88","createdAt":"2026-03-01T07:59:59.999Z"},{"amount":"400.00","createdAt":"2026-03-10T10:00:00.000Z"},{"amount":"0.10","createdAt":"2026-03-15T10:00:00.000Z"},{"amount":"0.10","createdAt":"2026-03-16T10:00:00.000Z"},{"amount":"0.10","createdAt":"2026-03-17T10:00:00.000Z"},{"amount":"60.00","createdAt":"2026-03-18T10:00:00.000Z"},{"amount":"10.00","createdAt":"2026-03-19T10:00:00.000Z"},{"amount":"400.00","createdAt":"2026-04-05T10:00:00.000Z"},{"amount":"400.00","createdAt":"2026-04-20T10:00:00.000Z"}]},
    {"currency":"EUR","balance":"309.40","available":"309.40","transactions":[{"amount":"460.00","createdAt":"2026-02-18T12:00:00.000Z"},{"amount":"200.00","createdAt":"2026-02-19T10:00:00.000Z"},{"amount":"50.00","createdAt":"2026-03-01T10:00:00.000Z"},{"amount":"0.70","createdAt":"2026-03-25T10:00:00.000Z"},{"amount":"0.10","createdAt":"2026-03-26T10:00:00.000Z"}]},
    {"currency":"EUR","balance":"150.00","available":"116.67","transactions":[{"amount":"200.00","createdAt":"2026-02-19T10:00:00.000Z"},{"amount":"50.00","createdAt":"2026-03-01T10:00:00.000Z"},{"amount":"33.33","createdAt":"2026-03-02T10:00:00.000Z"},{"amount":"100.00","createdAt":"2026-03-04T10:00:00.000Z"}]}
  ],
  "monthlyStats":[{"month":"2026-01","income":"1800.00","expense":"250.00","count":2},{"month":"2026-02","income":"460.00","expense":"0.00","count":1},{"month":"2026-02","income":"125.00","expense":"575.25","count":3},{"month":"2026-03","income":"0.10","expense":"0.70","count":2},{"month":"2026-03","income":"10.00","expense":"489.18","count":6},{"month":"2026-04","income":"400.00","expense":"400.00","count":2}]}}}
```

### Charlie
```json
{"data":{"user":{"name":"Charlie",
  "accounts":[
    {"currency":"USD","balance":"1047.23","available":"1047.23","transactions":[{"amount":"1000.00","createdAt":"2026-01-01T01:00:00.000Z"},{"amount":"250.00","createdAt":"2026-01-20T10:00:00.000Z"},{"amount":"77.77","createdAt":"2026-01-22T10:00:00.000Z"},{"amount":"125.00","createdAt":"2026-02-02T10:00:00.000Z"},{"amount":"120.00","createdAt":"2026-02-05T10:00:00.000Z"},{"amount":"120.00","createdAt":"2026-02-06T10:00:00.000Z"},{"amount":"120.00","createdAt":"2026-03-02T10:00:00.000Z"},{"amount":"5000.00","createdAt":"2026-03-03T10:00:00.000Z"}]},
    {"currency":"GBP","balance":"0.00","available":"0.00","transactions":[{"amount":"300.00","createdAt":"2026-03-04T10:00:00.000Z"},{"amount":"300.00","createdAt":"2026-03-05T10:00:00.000Z"}]}
  ],
  "monthlyStats":[{"month":"2026-01","income":"1250.00","expense":"77.77","count":3},{"month":"2026-02","income":"0.00","expense":"245.00","count":2},{"month":"2026-03","income":"120.00","expense":"0.00","count":1}]}}}
```


## Mutations
All three require `idempotencyKey` (1 to 128 characters) and return the created transaction. Repeating a request with the same key returns the same transaction and moves no money. The same key with different data fails with `IDEMPOTENCY_KEY_REUSED`. <img src="docs/images/vault.webp" alt="Hand-drawn safe with key and coins" width="100%">

```graphql
mutation { deposit(accountId: 1001, amount: "100.30", idempotencyKey: "dep-1") { id amount status createdAt } }
mutation { withdraw(accountId: 1001, amount: "20.00", idempotencyKey: "wd-1") { id amount status } }
mutation { transfer(fromAccountId: 1001, toAccountId: 501, amount: "5.25", idempotencyKey: "tr-1") { id amount type } }
```

```bash
curl -s localhost:3000/graphql -H 'content-type: application/json' \
  -d '{"query":"mutation { deposit(accountId: 1001, amount: \"10.00\", idempotencyKey: \"demo-1\") { id amount } }"}'
```

Amounts are decimal strings with at most two fraction digits and must be above zero. These are the error codes. <img src="docs/images/sandbox-mutation.webp" alt="Apollo Sandbox transfer mutation" width="100%">

| Error code | When |
|---|---|
| `INVALID_AMOUNT` | zero, negative, more than two fraction digits, not a number |
| `INVALID_IDEMPOTENCY_KEY` | key empty or longer than 128 characters |
| `IDEMPOTENCY_KEY_REUSED` | the key was already used for a different request |
| `ACCOUNT_NOT_FOUND` | unknown account id |
| `SAME_ACCOUNT` | transfer from an account to itself |
| `CURRENCY_MISMATCH` | transfer between accounts of different currencies (there are no exchange rates) |
| `INSUFFICIENT_FUNDS` | the available amount (balance minus active holds) is smaller than the amount |

## SHA-256
The task email asks for "SHA-256". GitHub cannot host SHA-256 git repositories. The template itself is stored in that format. So "Use this template" creates an empty repository. The files were copied into a regular one. Inside the service, SHA-256 is used where a wallet needs it. It is the fingerprint of a request (operation, accounts, amount) stored next to the idempotency key. A reused key with different data is detected by comparing fingerprints.

## Local development
`npm run build` and `npm run lint` must pass without errors. Run them before every commit.
```bash
cp .env.example .env     # DATABASE_URL for a Postgres on localhost
npm ci
npx prisma migrate deploy
npm run start:dev
```
## Built with
These are the tools behind the project. Each one is a small logo. <img src="https://skillicons.dev/icons?i=nestjs,ts,graphql,prisma,postgres,docker,nginx,vitest&perline=8" alt="Technology icons">
