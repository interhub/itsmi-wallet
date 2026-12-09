import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { walletError } from './errors.js';
import { formatMoney, parseAmount, type Money } from './money.js';
import { Transaction } from './models/transaction.model.js';
import { requestHash, type WalletOperation } from './request-hash.js';
import {
  findBalances,
  lockAccounts,
  toTransaction,
  TRANSACTION_COLUMNS,
  type TransactionRow,
} from './wallet.queries.js';

const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
const TRANSACTION_MAX_WAIT_MS = 5000;
const TRANSACTION_TIMEOUT_MS = 15000;

interface WalletCommand {
  operation: WalletOperation;
  fromAccountId: number | null;
  toAccountId: number | null;
  amount: Money;
  idempotencyKey: string;
}

/**
 * Raised when another request stored the same idempotency key between our
 * check and our insert. The whole attempt is rolled back and retried once,
 * so the retry finds the stored key.
 */
class IdempotencyKeyRace extends Error {}

@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService) {}

  deposit(
    accountId: number,
    amount: string,
    idempotencyKey: string,
  ): Promise<Transaction> {
    return this.execute({
      operation: 'deposit',
      fromAccountId: null,
      toAccountId: accountId,
      amount: parseAmount(amount),
      idempotencyKey,
    });
  }

  withdraw(
    accountId: number,
    amount: string,
    idempotencyKey: string,
  ): Promise<Transaction> {
    return this.execute({
      operation: 'withdraw',
      fromAccountId: accountId,
      toAccountId: null,
      amount: parseAmount(amount),
      idempotencyKey,
    });
  }

  transfer(
    fromAccountId: number,
    toAccountId: number,
    amount: string,
    idempotencyKey: string,
  ): Promise<Transaction> {
    const parsed = parseAmount(amount);
    if (fromAccountId === toAccountId) {
      throw walletError(
        'SAME_ACCOUNT',
        'Source and destination accounts must differ',
      );
    }
    return this.execute({
      operation: 'transfer',
      fromAccountId,
      toAccountId,
      amount: parsed,
      idempotencyKey,
    });
  }

  private async execute(command: WalletCommand): Promise<Transaction> {
    if (
      command.idempotencyKey.length < 1 ||
      command.idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LENGTH
    ) {
      throw walletError(
        'INVALID_IDEMPOTENCY_KEY',
        `Idempotency key must be 1 to ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
      );
    }
    try {
      return await this.attempt(command);
    } catch (error) {
      if (error instanceof IdempotencyKeyRace) {
        return this.attempt(command);
      }
      throw error;
    }
  }

  private attempt(command: WalletCommand): Promise<Transaction> {
    return this.prisma.$transaction(
      (tx) => this.applyInTransaction(tx, command),
      { maxWait: TRANSACTION_MAX_WAIT_MS, timeout: TRANSACTION_TIMEOUT_MS },
    );
  }

  private async applyInTransaction(
    tx: Prisma.TransactionClient,
    command: WalletCommand,
  ): Promise<Transaction> {
    const { fromAccountId, toAccountId, amount, idempotencyKey } = command;
    const involved = [fromAccountId, toAccountId].filter(
      (id): id is number => id !== null,
    );
    const hash = requestHash(command.operation, involved, formatMoney(amount));

    // Lock every involved account (ascending ids) before reading anything.
    const locked = await lockAccounts(
      tx,
      [...new Set(involved)].sort((a, b) => a - b),
    );

    const stored = await tx.$queryRaw<
      { request_hash: string; transaction_id: number }[]
    >`SELECT request_hash, transaction_id FROM idempotency_keys
      WHERE key = ${idempotencyKey}`;
    if (stored[0]) {
      if (stored[0].request_hash !== hash) {
        throw walletError(
          'IDEMPOTENCY_KEY_REUSED',
          'Idempotency key was already used for a different request',
        );
      }
      const rows = await tx.$queryRaw<TransactionRow[]>`
        SELECT ${TRANSACTION_COLUMNS} FROM transactions
        WHERE id = ${stored[0].transaction_id}`;
      return toTransaction(rows[0]);
    }

    const currencyById = new Map(locked.map((a) => [a.id, a.currency]));
    for (const id of involved) {
      if (!currencyById.has(id)) {
        throw walletError('ACCOUNT_NOT_FOUND', `Account ${id} was not found`);
      }
    }
    if (
      fromAccountId !== null &&
      toAccountId !== null &&
      currencyById.get(fromAccountId) !== currencyById.get(toAccountId)
    ) {
      throw walletError(
        'CURRENCY_MISMATCH',
        'Accounts have different currencies and there are no exchange rates',
      );
    }

    if (fromAccountId !== null) {
      const balances = await findBalances(tx, [fromAccountId]);
      const available = balances.get(fromAccountId)?.available;
      if (available === undefined || available.lessThan(amount)) {
        throw walletError(
          'INSUFFICIENT_FUNDS',
          `Account ${fromAccountId} has insufficient available funds`,
        );
      }
    }

    const amountText = formatMoney(amount);
    const inserted = await tx.$queryRaw<TransactionRow[]>`
      INSERT INTO transactions
        (account_from, account_to, amount, status, parent_id, created_at)
      VALUES
        (${fromAccountId}::int, ${toAccountId}::int, ${amountText}::numeric,
         'COMPLETED'::transaction_status, NULL, now())
      RETURNING ${TRANSACTION_COLUMNS}`;
    const row = inserted[0];

    const keyRows = await tx.$executeRaw`
      INSERT INTO idempotency_keys (key, request_hash, transaction_id)
      VALUES (${idempotencyKey}, ${hash}, ${row.id})
      ON CONFLICT (key) DO NOTHING`;
    if (keyRows === 0) {
      throw new IdempotencyKeyRace();
    }
    return toTransaction(row);
  }
}
