-- Money is stored as exact decimals. Existing values are rounded to the new scale.
ALTER TABLE "transactions"
  ALTER COLUMN "amount" SET DATA TYPE DECIMAL(20,4)
  USING round("amount"::numeric, 4);

-- Every ledger row moves a strictly positive amount.
ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_amount_positive" CHECK ("amount" > 0);

-- Seed rows were inserted with explicit ids, so move the sequences past them.
SELECT setval(
  pg_get_serial_sequence('users', 'id'),
  COALESCE((SELECT MAX("id") FROM "users"), 1),
  (SELECT MAX("id") FROM "users") IS NOT NULL
);
SELECT setval(
  pg_get_serial_sequence('accounts', 'id'),
  COALESCE((SELECT MAX("id") FROM "accounts"), 1),
  (SELECT MAX("id") FROM "accounts") IS NOT NULL
);
SELECT setval(
  pg_get_serial_sequence('transactions', 'id'),
  COALESCE((SELECT MAX("id") FROM "transactions"), 1),
  (SELECT MAX("id") FROM "transactions") IS NOT NULL
);

-- CreateIndex
CREATE INDEX "transactions_account_from_idx" ON "transactions"("account_from");

-- CreateIndex
CREATE INDEX "transactions_account_to_idx" ON "transactions"("account_to");

-- CreateIndex
CREATE INDEX "transactions_parent_id_idx" ON "transactions"("parent_id");

-- CreateTable
CREATE TABLE "idempotency_keys" (
    "key" TEXT NOT NULL,
    "request_hash" CHAR(64) NOT NULL,
    "transaction_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_keys_pkey" PRIMARY KEY ("key")
);

-- AddForeignKey
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
